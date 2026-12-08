#import "AppCodexProvider.h"
#import <CommonCrypto/CommonDigest.h>
#include <arpa/inet.h>
#include <copyfile.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pwd.h>
#include <signal.h>
#include <spawn.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

#ifndef MADBI_PROVIDER_FIXTURE_DIGEST
#define MADBI_PROVIDER_FIXTURE_DIGEST "39acf979729dd290f9a24ee38b2914e036c91b65952872e28ae2a6b88a7db7c1"
#endif
static NSString *const ExpectedDigest=@MADBI_PROVIDER_FIXTURE_DIGEST;
static NSString *const ChildProfile=@"(version 1)\n"
    "(allow default)\n"
    "(deny file-read-data)\n"
    "(allow file-read-data (literal \"/\") (subpath \"/System\") (subpath \"/usr/lib\"))\n"
    "(deny file-read-data (subpath \"/System/Volumes/Data\"))\n"
    "(allow file-read-data (subpath (param \"CDX_ROOT\")))\n"
    "(deny file-write*)\n"
    "(allow file-write* (subpath (param \"CDX_ROOT\")))\n"
    "(allow file-read-data file-write* (subpath (param \"CDX_ACCOUNT\")))\n"
    "(deny process-fork)\n"
    "(deny process-exec)\n"
    "(allow process-exec (literal (param \"CDX_BINARY\")))\n"
    "(deny network-inbound network-bind)\n"
    "(allow network-inbound network-bind (local ip \"localhost:1455\") (local ip \"localhost:1457\"))";

enum { ProviderReady=1, ProviderData=2, ProviderReaped=3, ProviderUnknown=5,
    ProviderScopeRefused=6, ProviderBinaryRefused=7, ProviderSpawnRefused=8,
    ProviderExitedBeforeOutput=9 };

static int64_t ProviderClock(void) {
    return (int64_t)(NSProcessInfo.processInfo.systemUptime * 1000);
}

static BOOL ProviderNonblocking(int fd) {
    int flags=fcntl(fd,F_GETFL);
    return flags>=0 && fcntl(fd,F_SETFL,flags|O_NONBLOCK)==0;
}

static BOOL ProviderWrite(int fd,const void *bytes,size_t length,BOOL socketWrite) {
    const uint8_t *cursor=bytes;
    int64_t deadline=ProviderClock()+1200;
    while (length) {
        int64_t remaining=deadline-ProviderClock();
        if (remaining<=0) return NO;
        struct pollfd p={fd,POLLOUT,0};
        int selected=poll(&p,1,(int)remaining);
        if (selected<0 && errno==EINTR) continue;
        if (selected<=0 || !(p.revents&POLLOUT)) return NO;
        ssize_t n=socketWrite?send(fd,cursor,length,0):write(fd,cursor,length);
        if (n<0 && (errno==EAGAIN || errno==EINTR)) continue;
        if (n<=0) return NO;
        cursor+=(size_t)n;
        length-=(size_t)n;
    }
    return YES;
}

static BOOL ProviderFrame(int fd,uint8_t type,const void *content,uint32_t length) {
    uint8_t header[5]={type};
    uint32_t encoded=htonl(length);
    memcpy(header+1,&encoded,4);
    return ProviderWrite(fd,header,sizeof header,YES) &&
        (!length || ProviderWrite(fd,content,length,YES));
}

static BOOL ProviderPrivateDirectory(NSString *path) {
    struct stat stat;
    return lstat(path.fileSystemRepresentation,&stat)==0 && S_ISDIR(stat.st_mode) &&
        stat.st_uid==getuid() && (stat.st_mode&0777)==0700;
}

static NSString *ProviderResolved(NSString *path) {
    char checked[PATH_MAX];
    if (!realpath(path.fileSystemRepresentation,checked)) return nil;
    return [NSFileManager.defaultManager stringWithFileSystemRepresentation:checked length:strlen(checked)];
}

static BOOL ProviderBinaryMatches(NSString *path) {
    int fd=open(path.fileSystemRepresentation,O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
    if (fd<0) return NO;
    struct stat stat;
    BOOL valid=fstat(fd,&stat)==0 && S_ISREG(stat.st_mode) && stat.st_size>0 &&
        stat.st_size<=400*1024*1024;
    if (!valid) { close(fd);return NO; }
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    CC_SHA256_CTX hash;
    CC_SHA256_Init(&hash);
    uint8_t block[64*1024],digest[CC_SHA256_DIGEST_LENGTH];
    for (;;) {
        ssize_t n=read(fd,block,sizeof block);
        if (n<0 && errno==EINTR) continue;
        if (n<0) valid=NO;
        if (n<=0) break;
        CC_SHA256_Update(&hash,block,(CC_LONG)n);
    }
    CC_SHA256_Final(digest,&hash);
#pragma clang diagnostic pop
    close(fd);
    NSMutableString *hex=[NSMutableString stringWithCapacity:64];
    for (size_t i=0;i<sizeof digest;i++) [hex appendFormat:@"%02x",digest[i]];
    return valid && [hex isEqualToString:ExpectedDigest];
}

static BOOL ProviderPeer(int connection,pid_t expected) {
    pid_t source=0;
    socklen_t length=sizeof source;
    uid_t uid=0;
    gid_t gid=0;
    return expected>0 && !getsockopt(connection,SOL_LOCAL,LOCAL_PEERPID,&source,&length) &&
        length==sizeof source && source==expected && !getpeereid(connection,&uid,&gid) && uid==getuid();
}

static NSString *ProviderAttempt(int connection,NSString *parent) {
    char line[64];
    size_t used=0;
    int64_t deadline=ProviderClock()+1200;
    while (used+1<sizeof line && ProviderClock()<deadline) {
        struct pollfd p={connection,POLLIN,0};
        int64_t remaining=deadline-ProviderClock();
        if (remaining<=0) return nil;
        int selected=poll(&p,1,(int)remaining);
        if (selected<0 && errno==EINTR) continue;
        if (selected<=0 || !(p.revents&POLLIN)) return nil;
        if (recv(connection,line+used,1,0)!=1) return nil;
        if (line[used]=='\n') break;
        used++;
    }
    static const char prefix[]="OPEN madbi-codex-";
    if (used!=sizeof prefix-1+6 || memcmp(line,prefix,sizeof prefix-1) || line[used]!='\n') return nil;
    for (size_t i=sizeof prefix-1;i<used;i++) {
        unsigned char c=(unsigned char)line[i];
        if (!((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>='0'&&c<='9'))) return nil;
    }
    line[used]=0;
    NSString *path=[parent stringByAppendingPathComponent:[NSString stringWithUTF8String:line+5]];
    if (![ProviderResolved(path) isEqualToString:path] || !ProviderPrivateDirectory(path)) return nil;
    for (NSString *dir in @[@"home",@"home/.codex",@"tmp",@"work"])
        if (!ProviderPrivateDirectory([path stringByAppendingPathComponent:dir])) return nil;
    NSArray *contents=[NSFileManager.defaultManager contentsOfDirectoryAtPath:
        [path stringByAppendingPathComponent:@"home/.codex"] error:nil];
    if (!contents || contents.count) return nil;
    return path;
}

static BOOL ProviderWait(NSTask *task,int duration) {
    int64_t deadline=ProviderClock()+duration;
    while (task.running && ProviderClock()<deadline) usleep(10000);
    return !task.running;
}

static BOOL ProviderStop(NSTask *task,NSFileHandle *childInput) {
    [childInput closeFile];
    if (ProviderWait(task,250)) return YES;
    if (task.running) kill(task.processIdentifier,SIGTERM);
    if (ProviderWait(task,450)) return YES;
    if (task.running) kill(task.processIdentifier,SIGKILL);
    return ProviderWait(task,650);
}

static BOOL ProviderPump(int peer,NSFileHandle *input,NSFileHandle *output) {
    int inFD=input.fileDescriptor,outFD=output.fileDescriptor;
    uint8_t data[16384];
    if (!ProviderNonblocking(inFD) || !ProviderNonblocking(outFD) ||
        fcntl(inFD,F_SETNOSIGPIPE,1)!=0) return NO;
    BOOL emitted=NO;
    const int64_t until=ProviderClock()+30*60*1000;
    while (ProviderClock()<until) {
        struct pollfd f[]={{peer,POLLIN,0},{outFD,POLLIN,0}};
        int rc=poll(f,2,500);
        if (rc<0) { if (errno==EINTR) continue; return NO; }
        if (f[0].revents) {
            ssize_t n=recv(peer,data,sizeof data,0);
            if (n<=0 || !ProviderWrite(inFD,data,(size_t)n,NO)) return NO;
        }
        if (f[1].revents) {
            ssize_t n=read(outFD,data,sizeof data);
            if (n==0) return !emitted;
            if (n<0 || !ProviderFrame(peer,ProviderData,data,(uint32_t)n)) return NO;
            emitted=YES;
        }
    }
    return NO;
}

static BOOL ProviderExitedAbnormally(NSTask *task,BOOL emptyEOF) {
    return emptyEOF && ProviderWait(task,80) &&
        (task.terminationReason==NSTaskTerminationReasonUncaughtSignal || task.terminationStatus!=0);
}

static BOOL ProviderServe(int peer,NSString *parent,NSString *vendor,NSString *accountHome) {
    NSString *root=ProviderAttempt(peer,parent);
    if (!root || !ProviderPrivateDirectory(accountHome) || ![ProviderResolved(accountHome) isEqualToString:accountHome]) {
        ProviderFrame(peer,ProviderScopeRefused,NULL,0); return YES;
    }
    NSString *staged=[root stringByAppendingPathComponent:@"runner"];
    if (copyfile(vendor.fileSystemRepresentation,staged.fileSystemRepresentation,NULL,
                 COPYFILE_DATA|COPYFILE_STAT|COPYFILE_EXCL) ||
        chmod(staged.fileSystemRepresentation,0500) || !ProviderBinaryMatches(staged)) {
        ProviderFrame(peer,ProviderBinaryRefused,NULL,0);
        return YES;
    }

    struct pollfd active={peer,POLLIN,0};
    if (poll(&active,1,0)>0 && active.revents) return YES;
    NSTask *task=[NSTask new];
    NSPipe *inPipe=[NSPipe pipe],*outPipe=[NSPipe pipe];
    task.standardInput=inPipe;
    task.standardOutput=outPipe;
    task.standardError=NSFileHandle.fileHandleWithNullDevice;
    task.executableURL=[NSURL fileURLWithPath:@"/usr/bin/sandbox-exec"];
    task.currentDirectoryURL=[NSURL fileURLWithPath:[root stringByAppendingPathComponent:@"work"]];
    NSString *home=[root stringByAppendingPathComponent:@"home"];
    task.environment=@{@"HOME":home,@"CFFIXED_USER_HOME":home,
        @"CODEX_HOME":accountHome,
        @"TMPDIR":[root stringByAppendingPathComponent:@"tmp"],@"PATH":@"/usr/bin:/bin"};
    task.arguments=@[@"-D",[@"CDX_ROOT=" stringByAppendingString:root],
        @"-D",[@"CDX_BINARY=" stringByAppendingString:staged],
        @"-D",[@"CDX_ACCOUNT=" stringByAppendingString:accountHome],@"-p",ChildProfile,
        staged,@"app-server",@"--listen",@"stdio://",
        @"-c",@"cli_auth_credentials_store=\"file\"",@"-c",@"sandbox_mode=\"read-only\"",
        @"-c",@"approval_policy=\"never\"",@"-c",@"features.system_proxy_fallback=false",
        @"-c",@"features.respect_system_proxy=false",@"-c",@"web_search=\"disabled\"",
        @"-c",@"features.shell_tool=false",@"-c",@"features.hooks=false",
        @"-c",@"features.apps=false",@"-c",@"features.plugins=false",
        @"-c",@"features.multi_agent=false",@"-c",@"features.skill_mcp_dependency_install=false",
        @"-c",@"model_provider=\"openai\"",@"-c",@"chatgpt_base_url=\"https://chatgpt.com/backend-api/\""];
    NSError *error=nil;
    if (![task launchAndReturnError:&error]) { ProviderFrame(peer,ProviderSpawnRefused,NULL,0); return YES; }
    BOOL emptyEOF=ProviderFrame(peer,ProviderReady,NULL,0) &&
        ProviderPump(peer,inPipe.fileHandleForWriting,outPipe.fileHandleForReading);
    BOOL earlyExit=ProviderExitedAbnormally(task,emptyEOF);
    BOOL reaped=ProviderStop(task,inPipe.fileHandleForWriting);
    [outPipe.fileHandleForReading closeFile];
    ProviderFrame(peer,!reaped?ProviderUnknown:earlyExit?ProviderExitedBeforeOutput:ProviderReaped,NULL,0);
    return reaped;
}

@interface MadBIAppCodexProvider ()
@property(nonatomic,readwrite) NSString *socketPath;
@property(nonatomic) NSString *root;
@property(nonatomic) NSString *entry;
@property(nonatomic) NSString *vendor;
@property(nonatomic) NSString *accountHome;
@property(nonatomic) int accountLock;
@property(nonatomic) dispatch_source_t source;
@property(nonatomic) dispatch_queue_t acceptQueue;
@property(nonatomic) pid_t serverPID;
@property(nonatomic) int activePeer;
@property(nonatomic) BOOL invalidated;
@property(nonatomic) BOOL recoverable;
@end

@implementation MadBIAppCodexProvider
- (NSDictionary<NSString *,NSString *> *)serverEnvironment {
    return @{@"MADBI_APP_CODEX_SOCKET":self.socketPath,@"MADBI_APP_CODEX_INSTALL_ENTRY":self.entry,
             @"MADBI_APP_CODEX_ACCOUNT_HOME":self.accountHome};
}
- (BOOL)attachServerPID:(pid_t)pid {
    @synchronized (self) {
        if (pid<=0 || self.invalidated || (self.serverPID && self.serverPID!=pid)) return NO;
        self.serverPID=pid;
        return YES;
    }
}
- (void)removeRootIfIdle {
    if (!self.invalidated || !self.recoverable || self.activePeer>=0) return;
    [NSFileManager.defaultManager removeItemAtPath:self.root error:nil];
    if (self.accountLock>=0) { close(self.accountLock); self.accountLock=-1; }
}
- (void)invalidate {
    @synchronized (self) {
        if (self.invalidated) return;
        self.invalidated=YES;
        if (self.activePeer>=0) shutdown(self.activePeer,SHUT_RDWR);
        dispatch_source_cancel(self.source);
    }
    int64_t deadline=ProviderClock()+1800;
    while (ProviderClock()<deadline) {
        @synchronized (self) { if (self.activePeer<0) return; }
        usleep(10000);
    }
}
- (void)acceptPeerFrom:(int)listener {
    int peer=accept(listener,NULL,NULL);
    if (peer<0) return;
    int yes=1;
    if (!ProviderNonblocking(peer) || setsockopt(peer,SOL_SOCKET,SO_NOSIGPIPE,&yes,sizeof yes) ||
        fcntl(peer,F_SETFD,FD_CLOEXEC)<0) { close(peer);return; }
    @synchronized (self) {
        if (self.invalidated || !self.recoverable || self.activePeer>=0 || !ProviderPeer(peer,self.serverPID)) {
            close(peer);
            return;
        }
        self.activePeer=peer;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^{
        BOOL recovered=ProviderServe(peer,self.root,self.vendor,self.accountHome);
        @synchronized (self) {
            self.recoverable=recovered;
            self.activePeer=-1;
            close(peer);
            [self removeRootIfIdle];
        }
    });
}
@end

static MadBIAppCodexProvider *ProviderListen(NSString *entry,NSString *vendor,NSString *accountHome,int accountLock) {
    char unique[]="/private/tmp/madbi-app-codex.XXXXXX";
    if (!mkdtemp(unique)) return nil;
    NSString *root=[NSString stringWithUTF8String:unique];
    NSString *path=[root stringByAppendingPathComponent:@"rpc.sock"];
    const char *socketName=path.fileSystemRepresentation;
    struct sockaddr_un local={.sun_family=AF_UNIX};
    if (strlen(socketName)>=sizeof local.sun_path) {
        [NSFileManager.defaultManager removeItemAtPath:root error:nil];
        return nil;
    }
    memcpy(local.sun_path,socketName,strlen(socketName)+1);
    int listener=socket(AF_UNIX,SOCK_STREAM,0);
    if (listener<0 || !ProviderNonblocking(listener) || fcntl(listener,F_SETFD,FD_CLOEXEC)<0 ||
        bind(listener,(struct sockaddr *)&local,sizeof local) || chmod(socketName,0600) || listen(listener,4)) {
        if (listener>=0) close(listener);
        [NSFileManager.defaultManager removeItemAtPath:root error:nil];
        return nil;
    }
    MadBIAppCodexProvider *provider=[MadBIAppCodexProvider new];
    provider.root=root;
    provider.socketPath=path;
    provider.entry=entry;
    provider.vendor=vendor;
    provider.accountHome=accountHome;
    provider.accountLock=accountLock;
    provider.activePeer=-1;
    provider.recoverable=YES;
    provider.acceptQueue=dispatch_queue_create("madbi.codex.provider",DISPATCH_QUEUE_SERIAL);
    provider.source=dispatch_source_create(DISPATCH_SOURCE_TYPE_READ,(uintptr_t)listener,0,provider.acceptQueue);
    dispatch_source_set_event_handler(provider.source,^{[provider acceptPeerFrom:listener];});
    dispatch_source_set_cancel_handler(provider.source,^{
        close(listener);
        @synchronized (provider) { [provider removeRootIfIdle]; }
    });
    dispatch_resume(provider.source);
    return provider;
}

MadBIAppCodexProvider *MadBIStartCodexProvider(void) {
    struct passwd *identity=getpwuid(getuid());
    if (!identity || !identity->pw_dir) return nil;
    NSString *home=ProviderResolved([NSString stringWithUTF8String:identity->pw_dir]);
    if (!home || [home isEqualToString:@"/"]) return nil;
    NSString *entry=[home stringByAppendingPathComponent:@".local/bin/codex"];
    NSString *package=[home stringByAppendingPathComponent:@".local/lib/node_modules/@openai/codex"];
    NSString *shim=[package stringByAppendingPathComponent:@"bin/codex.js"];
    NSString *vendor=[package stringByAppendingPathComponent:
        @"node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex"];
    if (![ProviderResolved(entry) isEqualToString:shim] || access(entry.fileSystemRepresentation,X_OK) ||
        ![ProviderResolved(vendor) isEqualToString:vendor] || access(vendor.fileSystemRepresentation,X_OK)) return nil;
    NSString *support=[home stringByAppendingPathComponent:@"Library/Application Support"];
    struct stat parent;
    if (![ProviderResolved(support) isEqualToString:support] ||
        lstat(support.fileSystemRepresentation,&parent) || !S_ISDIR(parent.st_mode) ||
        parent.st_uid!=getuid() || (parent.st_mode&0022)) return nil;
    NSString *accountHome=[support stringByAppendingPathComponent:@"MadBI-Codex"];
    if ((mkdir(accountHome.fileSystemRepresentation,0700) && errno!=EEXIST) ||
        !ProviderPrivateDirectory(accountHome) ||
        ![ProviderResolved(accountHome) isEqualToString:accountHome]) return nil;
    int lock=open(accountHome.fileSystemRepresentation,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
    if (lock<0) return nil;
    if (flock(lock,LOCK_EX|LOCK_NB)) { close(lock); return nil; }
    MadBIAppCodexProvider *provider=ProviderListen(entry,vendor,accountHome,lock);
    if (!provider) close(lock);
    return provider;
}
