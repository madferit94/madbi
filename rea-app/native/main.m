#import <AppKit/AppKit.h>
#import "LocalCliDiscovery.h"
#import "AppCodexProvider.h"
#import <WebKit/WebKit.h>
#import "ChartPNG.h"
#import "PdfExport.h"
#import "WorkbookSave.h"
#import <Security/Security.h>
#import <ImageIO/ImageIO.h>
#include <errno.h>
#include <math.h>
#include <poll.h>
#include <pwd.h>
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>

// A deadline for the child readiness handshake, shared by GUI and --check.
static const NSTimeInterval startupTimeout = 10;


static NSString *const origin = @"http://127.0.0.1:4455";
// Only the signed system installation is eligible. No paths are accepted from web content.
static NSString *CodexProductMark(void) {
    NSURL *bundle = [NSURL fileURLWithPath:@"/Applications/ChatGPT.app" isDirectory:YES];
    NSURL *icon = [bundle URLByAppendingPathComponent:@"Contents/Resources/app.icns"];
    if (![icon.path isEqualToString:icon.URLByResolvingSymlinksInPath.path]) return nil;
    SecStaticCodeRef code = NULL;
    if (SecStaticCodeCreateWithPath((__bridge CFURLRef)bundle, kSecCSDefaultFlags, &code) != errSecSuccess) return nil;
    SecRequirementRef requirement = NULL;
    CFStringRef signer = CFSTR("anchor apple generic and identifier \"com.openai.codex\" and certificate leaf[subject.OU] = \"2DC432GLL2\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists");
    OSStatus status = SecRequirementCreateWithString(signer, kSecCSDefaultFlags, &requirement);
    if (status == errSecSuccess) {
        status = SecStaticCodeCheckValidity(code, kSecCSStrictValidate | kSecCSNoNetworkAccess, requirement);
        CFRelease(requirement);
    }
    CFRelease(code);
    if (status != errSecSuccess) return nil;
    NSData *data = [NSData dataWithContentsOfURL:icon];
    if (!data) return nil;
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!source) return nil;
    NSDictionary *options = @{(__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
                              (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize:@48};
    CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
    CFRelease(source);
    if (!image) return nil;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:image];
    CGImageRelease(image);
    NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    if (!png.length || png.length > 48000) return nil;
    return [@"data:image/png;base64," stringByAppendingString:[png base64EncodedStringWithOptions:0]];
}
static NSString *nativeCliStatesJSON(void) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:localCliDiscovery(NSHomeDirectory()) options:0 error:nil];
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"{}";
}

@interface Desktop : NSObject <NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, NSWindowDelegate>
@property(strong) NSTask *server;
@property(strong) NSTask *bridge;
@property(strong) MadBIAppCodexProvider *codexProvider;
@property(strong) NSPipe *lifetime;
@property(strong) NSPipe *bridgeLifetime;
@property(strong) NSWindow *window;
@property(strong) WKWebView *view;
@property(copy) NSString *uiToken;
@end

static BOOL isOfficialCodexLoginURL(NSURL *url) {
    if (!url || url.absoluteString.length > 4096) return NO;
    NSURLComponents *auth=[NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (![auth.scheme isEqualToString:@"https"] || ![auth.host isEqualToString:@"auth.openai.com"] ||
        (auth.port && ![auth.port isEqualToNumber:@443]) || ![auth.percentEncodedPath isEqualToString:@"/oauth/authorize"] ||
        auth.user || auth.password || auth.fragment) return NO;

    NSArray<NSString *> *required=@[@"client_id",@"state",@"code_challenge",@"code_challenge_method",
                                     @"response_type",@"redirect_uri"];
    NSMutableDictionary<NSString *,NSString *> *values=[NSMutableDictionary new];
    for (NSURLQueryItem *item in auth.queryItems) {
        if (![required containsObject:item.name]) continue;
        if (!item.value.length || values[item.name]) return NO;
        values[item.name]=item.value;
    }
    if (values.count != required.count || ![values[@"response_type"] isEqualToString:@"code"] ||
        ![values[@"code_challenge_method"] isEqualToString:@"S256"]) return NO;
    NSURLComponents *callback=[NSURLComponents componentsWithString:values[@"redirect_uri"]];
    return [callback.scheme isEqualToString:@"http"] && [callback.host isEqualToString:@"127.0.0.1"] &&
           ([callback.port isEqualToNumber:@1455] || [callback.port isEqualToNumber:@1457]) &&
           [callback.percentEncodedPath isEqualToString:@"/auth/callback"] &&
           !callback.user && !callback.password && !callback.query && !callback.fragment;
}

// Once readiness has been consumed, discard server stdout until EOF.
// Keep the read end alive for the worker; never collect or log its contents.
static void drainServerOutput(NSFileHandle *handle) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        __attribute__((objc_precise_lifetime)) NSFileHandle *reader = handle;
        char buffer[8192];
        ssize_t count;
        do {
            count = read(reader.fileDescriptor, buffer, sizeof(buffer));
        } while (count > 0 || (count < 0 && errno == EINTR));
    });
}

static NSString *resolvedServerPath(NSString *path) {
    char resolved[PATH_MAX];
    if (!path.length || !realpath(path.fileSystemRepresentation, resolved)) return nil;
    return [NSFileManager.defaultManager stringWithFileSystemRepresentation:resolved length:strlen(resolved)];
}

static NSArray<NSString *> *serverSandboxArguments(NSString *userHome, MadBIAppCodexProvider *provider) {
    NSString *home = resolvedServerPath(userHome);
    if (!home || [home isEqualToString:@"/"]) return nil;
    NSString *personal = [home stringByAppendingPathComponent:@".codex"];
    NSString *accountHome = [home stringByAppendingPathComponent:@"Library/Application Support/MadBI-Codex"];
    NSString *profile = @"(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip \"localhost:*\"))"
        "(deny file-read* file-write* (subpath (param \"MADBI_PERSONAL_CODEX\")))"
        "(deny file-read-data file-write* (subpath (param \"MADBI_CODEX_ACCOUNT\")))";
    NSMutableArray<NSString *> *arguments = [@[@"-D", [@"MADBI_PERSONAL_CODEX=" stringByAppendingString:personal],
        @"-D", [@"MADBI_CODEX_ACCOUNT=" stringByAppendingString:accountHome]] mutableCopy];
    // Resolve only the directory entry so the deny also covers a pre-existing symlink's target.
    struct stat entry;
    if (lstat(personal.fileSystemRepresentation, &entry) == 0) {
        if (S_ISLNK(entry.st_mode)) {
            NSString *target = resolvedServerPath(personal);
            if (!target) return nil;
            [arguments addObjectsFromArray:@[@"-D", [@"MADBI_PERSONAL_CODEX_TARGET=" stringByAppendingString:target]]];
            profile = [profile stringByAppendingString:@"(deny file-read* file-write* (subpath (param \"MADBI_PERSONAL_CODEX_TARGET\")))"];
        }
    } else if (errno != ENOENT) return nil;
    if (provider) {
        if (![provider.serverEnvironment[@"MADBI_APP_CODEX_ACCOUNT_HOME"] isEqualToString:accountHome]) return nil;
        [arguments addObjectsFromArray:@[@"-D", [@"MADBI_CODEX_SOCKET=" stringByAppendingString:provider.socketPath]]];
        profile = [profile stringByAppendingString:@"(allow network-outbound (remote unix-socket (literal (param \"MADBI_CODEX_SOCKET\"))))"];
    }
    [arguments addObjectsFromArray:@[@"-p", profile]];
    return arguments;
}

// A free loopback port for the agent bridge (the analysis server may only
// reach localhost, so the bridge lives there).
static int freeLoopbackPort(void) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return 0;
    struct sockaddr_in address = {0};
    address.sin_len = sizeof(address); address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK); address.sin_port = 0;
    socklen_t length = sizeof(address);
    int port = 0;
    if (bind(fd, (struct sockaddr *)&address, sizeof(address)) == 0 &&
        getsockname(fd, (struct sockaddr *)&address, &length) == 0) port = ntohs(address.sin_port);
    close(fd);
    return port;
}

@implementation Desktop
// Codex, Claude Code and Antigravity run as this user with their own sign-ins,
// outside the analysis server's network sandbox. The bridge accepts only the
// per-launch token and exits when the app closes the shared lifetime pipe.
- (void)startAgentBridgeIn:(NSURL *)runtime root:(NSURL *)root port:(int)port token:(NSString *)token {
    NSMutableDictionary *environment = [NSProcessInfo.processInfo.environment mutableCopy];
    for (NSString *key in @[@"ANTHROPIC_API_KEY", @"ANTHROPIC_AUTH_TOKEN", @"CLAUDE_CODE_OAUTH_TOKEN",
                            @"OPENAI_API_KEY", @"CODEX_API_KEY", @"GEMINI_API_KEY", @"GOOGLE_API_KEY"])
        [environment removeObjectForKey:key];
    environment[@"HOME"] = NSHomeDirectory();
    environment[@"PATH"] = [[NSHomeDirectory() stringByAppendingPathComponent:@".local/bin"]
        stringByAppendingString:@":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"];
    environment[@"MADBI_BRIDGE_PORT"] = [NSString stringWithFormat:@"%d", port];
    environment[@"MADBI_BRIDGE_TOKEN"] = token;
    environment[@"MADBI_AGENT_WORK"] = [root.path stringByAppendingPathComponent:@"agent-work"];
    self.bridge = [NSTask new];
    self.bridge.executableURL = [NSURL fileURLWithPath:@"/usr/local/bin/node"];
    self.bridge.arguments = @[@"agent-bridge.cjs"];
    self.bridge.currentDirectoryURL = runtime;
    self.bridge.environment = environment;
    // Its own pipe: NSTask closes a pipe's read end in this process after launch.
    self.bridgeLifetime = [NSPipe pipe];
    self.bridge.standardInput = self.bridgeLifetime;
    self.bridge.standardOutput = NSFileHandle.fileHandleWithNullDevice;
    self.bridge.standardError = NSFileHandle.fileHandleWithNullDevice;
    NSError *error = nil;
    if (![self.bridge launchAndReturnError:&error]) { NSLog(@"agent bridge: %@", error); self.bridge = nil; }
}
- (BOOL)startServer {
    NSURL *root = NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent;
    NSURL *runtime = [root URLByAppendingPathComponent:@"runtime"];
    self.server = [NSTask new];
    self.server.currentDirectoryURL = runtime;
    self.server.executableURL = [NSURL fileURLWithPath:@"/usr/bin/sandbox-exec"];
    int bridgePort = freeLoopbackPort();
    NSString *bridgeToken = [[NSUUID.UUID.UUIDString stringByAppendingString:NSUUID.UUID.UUIDString]
        stringByReplacingOccurrencesOfString:@"-" withString:@""];
    NSMutableDictionary *environment = [@{@"MADBI_NATIVE_CLI_STATES":nativeCliStatesJSON(),
        @"HOME":[root.path stringByAppendingPathComponent:@"local-home"],
        @"TMPDIR":[root.path stringByAppendingPathComponent:@"tmp/"],
        @"NODE_ENV":@"production", @"NEXT_TELEMETRY_DISABLED":@"1",
        @"PATH":@"/usr/bin:/bin:/usr/local/bin", @"MADBI_CODEX_LOGIN_NATIVE":@"1"} mutableCopy];
    if (bridgePort > 0) {
        environment[@"MADBI_BRIDGE_PORT"] = [NSString stringWithFormat:@"%d", bridgePort];
        environment[@"MADBI_BRIDGE_TOKEN"] = bridgeToken;
    }
    // Per-launch secret for the app's own web view (sent as an HttpOnly cookie):
    // the server refuses API calls from other local programs that only fake
    // the Origin header. A copy stays in tmp/ui-token (0600) for local tests.
    self.uiToken = [[NSUUID.UUID.UUIDString stringByAppendingString:NSUUID.UUID.UUIDString]
        stringByReplacingOccurrencesOfString:@"-" withString:@""];
    environment[@"MADBI_UI_TOKEN"] = self.uiToken;
    NSString *tmpDir = [root.path stringByAppendingPathComponent:@"tmp"];
    [NSFileManager.defaultManager createDirectoryAtPath:tmpDir withIntermediateDirectories:YES attributes:nil error:nil];
    NSString *tokenFile = [tmpDir stringByAppendingPathComponent:@"ui-token"];
    [NSFileManager.defaultManager removeItemAtPath:tokenFile error:nil];
    [NSFileManager.defaultManager createFileAtPath:tokenFile contents:[self.uiToken dataUsingEncoding:NSUTF8StringEncoding]
        attributes:@{NSFilePosixPermissions:@0600}];
    self.codexProvider = MadBIStartCodexProvider();
    struct passwd *identity = getpwuid(getuid());
    NSString *userHome = identity && identity->pw_dir ? [NSString stringWithUTF8String:identity->pw_dir] : nil;
    NSArray<NSString *> *policy = serverSandboxArguments(userHome, self.codexProvider);
    if (!policy) {
        [self.codexProvider invalidate];
        return NO;
    }
    if (self.codexProvider) {
        environment[@"MADBI_APP_CODEX_SOCKET"] = self.codexProvider.socketPath;
        environment[@"MADBI_APP_CODEX_INSTALL_ENTRY"] = self.codexProvider.serverEnvironment[@"MADBI_APP_CODEX_INSTALL_ENTRY"];
        environment[@"MADBI_APP_CODEX_ACCOUNT_HOME"] = self.codexProvider.serverEnvironment[@"MADBI_APP_CODEX_ACCOUNT_HOME"];
    }
    self.server.arguments = [policy arrayByAddingObjectsFromArray:@[@"/usr/local/bin/node", @"desktop-server.cjs"]];
    self.server.environment = environment;
    self.lifetime = [NSPipe pipe];
    self.server.standardInput = self.lifetime;
    if (bridgePort > 0) [self startAgentBridgeIn:runtime root:root port:bridgePort token:bridgeToken];
    NSPipe *output = [NSPipe pipe];
    self.server.standardOutput = output;
    NSError *error = nil;
    MadBIAppCodexProvider *provider = self.codexProvider;
    self.server.terminationHandler = ^(NSTask *task) { [provider invalidate]; };
    if (![self.server launchAndReturnError:&error]) {
        [provider invalidate];
        NSLog(@"%@", error);
        return NO;
    }
    if (provider && ![provider attachServerPID:self.server.processIdentifier]) {
        [provider invalidate];
    }
    struct pollfd pipeFD = {output.fileHandleForReading.fileDescriptor, POLLIN, 0};
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + startupTimeout;
    const char marker[] = "DESKTOP_READY";
    size_t matched = 0;
    BOOL otherLine = NO;
    const char *failure = "서버 준비 신호 대기 시간 초과 (10초)";
    for (;;) {
        double remaining = deadline - NSProcessInfo.processInfo.systemUptime;
        if (remaining <= 0) break;
        int result = poll(&pipeFD, 1, (int)ceil(remaining * 1000));
        if (result == 0) break;
        if (result < 0 && errno == EINTR) continue;
        if (result < 0) { failure = "서버 준비 통로 확인 실패"; break; }
        char bytes[4096];
        ssize_t count = read(pipeFD.fd, bytes, sizeof(bytes));
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) {
            failure = count == 0 ? "준비 신호 전에 서버 출력 종료" : "서버 준비 신호 읽기 실패";
            break;
        }
        for (ssize_t i = 0; i < count; i++) {
            if (bytes[i] == '\n') {
                if (!otherLine && matched == sizeof(marker) - 1) {
                    drainServerOutput(output.fileHandleForReading);
                    return YES;
                }
                matched = 0;
                otherLine = NO;
            } else if (!otherLine && matched < sizeof(marker) - 1 && bytes[i] == marker[matched]) {
                matched++;
            } else {
                otherLine = YES;
            }
        }
    }
    fprintf(stderr, "분석 앱 시작 실패: %s\n", failure);
    [self.lifetime.fileHandleForWriting closeFile];
    if (self.server.running) kill(self.server.processIdentifier, SIGKILL);
    [self.bridgeLifetime.fileHandleForWriting closeFile];
    if (self.bridge.running) [self.bridge terminate];
    [self.server waitUntilExit];
    return NO;
}
- (void)createProductView:(NSRect)frame {
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    self.view = [[WKWebView alloc] initWithFrame:frame configuration:config];
    self.view.navigationDelegate = self;
    self.view.UIDelegate = self;
}
// Standard menus: Quit/Hide, Edit shortcuts (copy and paste in the page),
// full screen, and Minimize (⌘M) / Zoom for the window.
- (void)installMainMenu {
    NSMenu *bar = [NSMenu new];
    NSMenuItem *(^add)(NSMenu *, NSString *, SEL, NSString *) = ^NSMenuItem *(NSMenu *menu, NSString *title, SEL action, NSString *key) {
        return [menu addItemWithTitle:title action:action keyEquivalent:key];
    };
    NSMenu *app = [[NSMenu alloc] initWithTitle:@"MadBI"];
    add(app, @"MadBI 숨기기", @selector(hide:), @"h");
    NSMenuItem *others = add(app, @"기타 숨기기", @selector(hideOtherApplications:), @"h");
    others.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    [app addItem:NSMenuItem.separatorItem];
    add(app, @"MadBI 종료", @selector(terminate:), @"q");
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"편집"];
    add(edit, @"실행 취소", NSSelectorFromString(@"undo:"), @"z");
    NSMenuItem *redo = add(edit, @"실행 복귀", NSSelectorFromString(@"redo:"), @"z");
    redo.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    [edit addItem:NSMenuItem.separatorItem];
    add(edit, @"잘라내기", @selector(cut:), @"x");
    add(edit, @"복사하기", @selector(copy:), @"c");
    add(edit, @"붙여넣기", @selector(paste:), @"v");
    add(edit, @"전체 선택", @selector(selectAll:), @"a");
    NSMenu *view = [[NSMenu alloc] initWithTitle:@"보기"];
    NSMenuItem *full = add(view, @"전체 화면", @selector(toggleFullScreen:), @"f");
    full.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagControl;
    NSMenu *window = [[NSMenu alloc] initWithTitle:@"윈도우"];
    add(window, @"최소화", @selector(performMiniaturize:), @"m");
    add(window, @"확대/축소", @selector(performZoom:), @"");
    for (NSMenu *menu in @[app, edit, view, window]) {
        NSMenuItem *item = [bar addItemWithTitle:menu.title action:nil keyEquivalent:@""];
        item.submenu = menu;
    }
    NSApplication.sharedApplication.mainMenu = bar;
    NSApplication.sharedApplication.windowsMenu = window;
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    [self createProductView:NSZeroRect];
    WKUserContentController *controller=self.view.configuration.userContentController;
    NSString *loginNavigation = [NSString stringWithFormat:
        @"if(location.origin==='%@'){Object.defineProperty(window,'__madbiNativeLoginNavigation',{value:true});}", origin];
    [controller addUserScript:[[WKUserScript alloc] initWithSource:loginNavigation
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    WKContentWorld *pdfWorld = [WKContentWorld worldWithName:@"MadBIPdfSave"];
    [controller addScriptMessageHandler:self contentWorld:pdfWorld name:@"madbiPDF"];
    [controller addUserScript:[[WKUserScript alloc] initWithSource:
        @"window.addEventListener('click',e=>{const b=e.target.closest?.('button[data-madbi-pdf]');if(e.isTrusted && b && document.getElementById('madbi-print'))webkit.messageHandlers.madbiPDF.postMessage(b.dataset.madbiPdf);});"
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES inContentWorld:pdfWorld]];
    WKContentWorld *world=[WKContentWorld worldWithName:@"MadBIChartClick"];
    [controller addUserScript:[[WKUserScript alloc] initWithSource:chartClickScript injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES inContentWorld:world]];
    [controller addScriptMessageHandler:self name:@"madbiChartPNG"];
    [controller addUserScript:[[WKUserScript alloc] initWithSource:workbookClickScript injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES inContentWorld:[WKContentWorld worldWithName:@"MadBIWorkbookSave"]]];
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,1000,720)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskResizable|NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"MadBI";
    self.window.contentView = self.view;
    // The OS supplies the saved frame in screen coordinates, including the title bar.
    NSString *frameName = @"MadBIWorkspace";
    if (![self.window setFrameUsingName:frameName]) {
        NSScreen *screen = NSScreen.mainScreen ?: self.window.screen;
        if (screen) {
            NSRect usable = screen.visibleFrame;
            NSRect initial = NSInsetRect(usable, NSWidth(usable) * 0.025,
                                         NSHeight(usable) * 0.025);
            [self.window setFrame:NSIntegralRect(initial) display:NO];
        } else {
            [self.window center];
        }
    }
    [self.window setFrameAutosaveName:frameName];
    self.window.contentMinSize = NSMakeSize(720, 480);
    self.window.collectionBehavior |= NSWindowCollectionBehaviorFullScreenPrimary;
    [self installMainMenu];
    [self.window makeKeyAndOrderFront:nil];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSString *mark = CodexProductMark();
        dispatch_async(dispatch_get_main_queue(), ^{
            if (mark) {
                NSString *script = [NSString stringWithFormat:@"if(location.origin==='%@'){Object.defineProperty(window,'__madbiCodexProductMark',{value:'%@'});}", origin, mark];
                WKUserScript *injection = [[WKUserScript alloc] initWithSource:script
                    injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES];
                [self.view.configuration.userContentController addUserScript:injection];
            }
            [self loadAppPage];
        });
    });
}
// The session cookie goes in before the first request so every page and API
// call from this web view carries it.
- (void)loadAppPage {
    NSHTTPCookie *cookie = self.uiToken ? [NSHTTPCookie cookieWithProperties:@{NSHTTPCookieName:@"madbi_ui", NSHTTPCookieValue:self.uiToken,
        NSHTTPCookieDomain:@"127.0.0.1", NSHTTPCookiePath:@"/", @"HttpOnly":@"TRUE", NSHTTPCookieSameSitePolicy:NSHTTPCookieSameSiteStrict}] : nil;
    NSURLRequest *request = [NSURLRequest requestWithURL:[NSURL URLWithString:origin]];
    if (!cookie) { [self.view loadRequest:request]; return; }
    [self.view.configuration.websiteDataStore.httpCookieStore setCookie:cookie completionHandler:^{ [self.view loadRequest:request]; }];
}
- (void)openOfficialLoginInBrowser:(NSURL *)url {
    NSWindow *window = self.window;
    NSWorkspaceOpenConfiguration *configuration = [NSWorkspaceOpenConfiguration configuration];
    configuration.activates = YES;
    [NSWorkspace.sharedWorkspace openURL:url configuration:configuration
        completionHandler:^(NSRunningApplication *app, NSError *error) {
        if (app && !error) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.window != window || !window.isVisible) return;
            NSAlert *alert = [NSAlert new];
            alert.messageText = @"공식 로그인 페이지를 열지 못했습니다.";
            alert.informativeText = @"Mac에서 기본 웹 브라우저를 열 수 있는지 확인한 뒤 공식 로그인 페이지 열기를 다시 눌러 주세요.";
            [alert beginSheetModalForWindow:window completionHandler:nil];
        });
    }];
}
static NSString *tableResultID(NSURL *url) {
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    NSString *prefix = @"/api/table-question/";
    if (![parts.scheme isEqualToString:@"http"] || ![parts.host isEqualToString:@"127.0.0.1"] ||
        ![parts.port isEqual:@4455] || parts.user || parts.password || parts.query || parts.fragment ||
        ![parts.percentEncodedPath hasPrefix:prefix]) return nil;
    NSString *identifier = [parts.percentEncodedPath substringFromIndex:prefix.length];
    NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:identifier];
    return [uuid.UUIDString.lowercaseString isEqualToString:identifier] ? identifier : nil;
}
// Code export of one table-question execution: /api/table-question/<id>/code?lang=sql|python.
// Returns the only file name this window will offer for it.
// Analysis exports: /api/analyses/<uuid>/exports/<name> with name
// dashboard-<16 hex>.html, cell-<uuid>.sql|py|csv, notebook.py or notebook.ipynb; saved as madbi-<name>.
static NSString *analysisExportFile(NSURL *url) {
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (![parts.scheme isEqualToString:@"http"] || ![parts.host isEqualToString:@"127.0.0.1"] ||
        ![parts.port isEqual:@4455] || parts.user || parts.password || parts.fragment || parts.query) return nil;
    NSString *path = parts.percentEncodedPath, *prefix = @"/api/analyses/";
    if (![path hasPrefix:prefix] || path.length < prefix.length + 36 + 9) return nil;
    NSString *analysis = [path substringWithRange:NSMakeRange(prefix.length, 36)];
    NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:analysis];
    if (![uuid.UUIDString.lowercaseString isEqualToString:analysis]) return nil;
    NSString *rest = [path substringFromIndex:prefix.length + 36];
    if (![rest hasPrefix:@"/exports/"]) return nil;
    NSString *name = [rest substringFromIndex:9];
    NSRegularExpression *allowed = [NSRegularExpression regularExpressionWithPattern:
        @"^(dashboard-[a-f0-9]{16}\\.html|cell-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\\.(sql|py|csv)|notebook\\.(py|ipynb))$" options:0 error:nil];
    if (![allowed firstMatchInString:name options:0 range:NSMakeRange(0, name.length)]) return nil;
    return [@"madbi-" stringByAppendingString:name];
}
static NSString *resultCodeFile(NSURL *url) {
    NSString *exported = analysisExportFile(url);
    if (exported) return exported;
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    NSString *prefix = @"/api/table-question/", *suffix = @"/code", *path = parts.percentEncodedPath;
    if (![parts.scheme isEqualToString:@"http"] || ![parts.host isEqualToString:@"127.0.0.1"] ||
        ![parts.port isEqual:@4455] || parts.user || parts.password || parts.fragment ||
        ![path hasPrefix:prefix] || ![path hasSuffix:suffix] || path.length != prefix.length + 36 + suffix.length) return nil;
    NSString *identifier = [path substringWithRange:NSMakeRange(prefix.length, 36)];
    NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:identifier];
    if (![uuid.UUIDString.lowercaseString isEqualToString:identifier]) return nil;
    NSString *extension = [parts.percentEncodedQuery isEqualToString:@"lang=sql"] ? @"sql" :
        [parts.percentEncodedQuery isEqualToString:@"lang=python"] ? @"py" : nil;
    return extension ? [NSString stringWithFormat:@"madbi-%@.%@", identifier, extension] : nil;
}
// File inputs (CSV, workbook) and page dialogs need a UI delegate in a
// WKWebView; only the app's own page (127.0.0.1:4455, this window) gets them.
- (BOOL)isOwnFrame:(WKFrameInfo *)frame {
    WKSecurityOrigin *origin = frame.securityOrigin;
    return self.window && frame.webView == self.view && [origin.protocol isEqual:@"http"] &&
        [origin.host isEqual:@"127.0.0.1"] && origin.port == 4455;
}
- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))done {
    if (![self isOwnFrame:frame] || self.window.attachedSheet) { done(nil); return; }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        done(result == NSModalResponseOK ? panel.URLs : nil);
    }];
}
- (void)webView:(WKWebView *)webView runJavaScriptAlertPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))done {
    if (![self isOwnFrame:frame] || self.window.attachedSheet) { done(); return; }
    NSAlert *alert = [NSAlert new];
    alert.messageText = message;
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) { done(); }];
}
- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))done {
    if (![self isOwnFrame:frame] || self.window.attachedSheet) { done(NO); return; }
    NSAlert *alert = [NSAlert new];
    alert.messageText = message;
    [alert addButtonWithTitle:@"확인"];
    [alert addButtonWithTitle:@"취소"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) { done(response == NSAlertFirstButtonReturn); }];
}
- (void)webView:(WKWebView *)webView navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download {
    download.delegate = self;
}
- (void)download:(WKDownload *)download willPerformHTTPRedirection:(NSHTTPURLResponse *)response
      newRequest:(NSURLRequest *)request decisionHandler:(void (^)(WKDownloadRedirectPolicy))decide {
    decide(WKDownloadRedirectPolicyCancel);
}
- (void)chartSaveError {
    NSAlert *alert=[NSAlert new];
    alert.messageText=@"PNG를 저장하지 못했습니다. 차트 크기와 새 파일명을 확인해 주세요.";
    [alert beginSheetModalForWindow:self.window completionHandler:nil];
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if ([message.name isEqual:@"madbiPDF"]) {
        if (![self isOwnFrame:message.frameInfo] || !message.frameInfo.mainFrame || self.window.attachedSheet ||
            ![@[@"report",@"dashboard"] containsObject:message.body]) return;
        NSSavePanel *panel = [NSSavePanel savePanel];
        panel.allowedFileTypes = @[@"pdf"];
        panel.nameFieldStringValue = [message.body isEqual:@"report"] ? @"MadBI-보고서.pdf" : @"MadBI-대시보드.pdf";
        [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
            if (result != NSModalResponseOK) return;
            writeMadbiPDF(self.view,panel.URL,^(BOOL ok) {
                if (ok) return;
                NSAlert *alert = [NSAlert new];
                alert.messageText = @"PDF를 저장하지 못했습니다. 새 파일명과 저장 위치를 확인해 주세요.";
                [alert beginSheetModalForWindow:self.window completionHandler:nil];
            });
        }];
        return;
    }
    WKSecurityOrigin *source=message.frameInfo.securityOrigin;
    if (![message.name isEqual:@"madbiChartPNG"] || !self.window || self.window.attachedSheet ||
        message.webView!=self.view || self.view.window!=self.window || !message.frameInfo.mainFrame ||
        ![source.protocol isEqual:@"http"] || ![source.host isEqual:@"127.0.0.1"] || source.port!=4455) return;
    NSDictionary *p=message.body;
    [self.view evaluateJavaScript:@"globalThis.consumeChart()" inFrame:message.frameInfo inContentWorld:[WKContentWorld worldWithName:@"MadBIChartClick"] completionHandler:^(id click,NSError *error) {
        if (error || ![click isKindOfClass:NSDictionary.class] || ![p isKindOfClass:NSDictionary.class] ||
            ![click[@"executionId"] isEqual:p[@"executionId"]] || ![click[@"rows"] isEqual:p[@"rows"]] ||
            ![click[@"caption"] isEqual:p[@"caption"]] || self.window.attachedSheet) return;
        NSData *png=chartPNG(p);
        if (!png.length) { [self chartSaveError]; return; }
        NSSavePanel *panel=[NSSavePanel savePanel];
        panel.allowedFileTypes=@[@"png"];
        panel.nameFieldStringValue=[NSString stringWithFormat:@"madbi-%@.png",p[@"executionId"]];
        [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse choice) {
            if (choice==NSModalResponseOK && ![png writeToURL:panel.URL options:NSDataWritingWithoutOverwriting error:NULL]) [self chartSaveError];
        }];
    }];
}
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response
    suggestedFilename:(NSString *)suggestedFilename completionHandler:(void (^)(NSURL *))finish {
    NSString *identifier = tableResultID(response.URL);
    NSHTTPURLResponse *http = [response isKindOfClass:NSHTTPURLResponse.class] ? (NSHTTPURLResponse *)response : nil;
    NSString *codeFile = identifier ? nil : resultCodeFile(response.URL);
    NSString *disposition = [http valueForHTTPHeaderField:@"Content-Disposition"];
    BOOL table = identifier && [response.MIMEType isEqualToString:@"text/csv"] && [disposition hasPrefix:@"attachment;"];
    BOOL code = codeFile && ([response.MIMEType isEqualToString:@"text/plain"] || [response.MIMEType isEqualToString:@"text/html"] ||
        ([codeFile hasSuffix:@".csv"] && [response.MIMEType isEqualToString:@"text/csv"]) ||
        ([codeFile hasSuffix:@".ipynb"] && [response.MIMEType isEqualToString:@"application/x-ipynb+json"])) &&
        [disposition isEqualToString:[NSString stringWithFormat:@"attachment; filename=\"%@\"", codeFile]];
    if ((!table && !code) || !self.window || http.statusCode != 200 ||
        ![response.URL isEqual:download.originalRequest.URL]) {
        finish(nil);
        return;
    }
    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = table ? [NSString stringWithFormat:@"madbi-%@.csv", identifier] : codeFile;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        NSURL *destination = result == NSModalResponseOK ? panel.URL : nil;
        if (destination && [[NSFileManager defaultManager] fileExistsAtPath:destination.path]) {
            finish(nil);
            NSAlert *alert = [[NSAlert alloc] init];
            alert.messageText = @"기존 파일을 보존했습니다. 다시 다운로드해 새 파일명을 선택해 주세요.";
            [alert beginSheetModalForWindow:self.window completionHandler:nil];
            return;
        }
        finish(destination);
    }];
}
- (void)saveWorkbook:(WKNavigationAction *)action execution:(NSString *)identifier {
    NSString *filename=[NSString stringWithFormat:@"madbi-%@.madbi",identifier];
    [self.view callAsyncJavaScript:readWorkbookScript arguments:@{@"url":action.request.URL.absoluteString,@"filename":filename}
        inFrame:action.sourceFrame inContentWorld:[WKContentWorld worldWithName:@"MadBIWorkbookSave"]
        completionHandler:^(id response,NSError *error) {
        if (!error && (!response || response==NSNull.null)) return;
        NSData *data=verifiedWorkbookBytes(response);
        if (self.window.attachedSheet) return;
        if (!data || error) {
            NSAlert *alert=[NSAlert new]; alert.messageText=@"이 실행의 워크북 파일을 확인할 수 없습니다.";
            [alert beginSheetModalForWindow:self.window completionHandler:nil]; return;
        }
        NSSavePanel *panel=[NSSavePanel savePanel];
        panel.allowedFileTypes=@[@"madbi"]; panel.nameFieldStringValue=filename;
        [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse choice) {
            if (choice!=NSModalResponseOK) return;
            if (![data writeToURL:panel.URL options:NSDataWritingWithoutOverwriting error:NULL]) {
                NSAlert *alert=[NSAlert new]; alert.messageText=@"새 파일에 저장하지 못했습니다. 다른 이름이나 위치를 선택해 주세요.";
                [alert beginSheetModalForWindow:self.window completionHandler:nil];
            }
        }];
    }];
}
- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *url = action.request.URL;
    WKSecurityOrigin *source = action.sourceFrame.securityOrigin;
    if (webView == self.view && self.window && webView.window == self.window &&
        action.sourceFrame.mainFrame && action.targetFrame.mainFrame &&
        [source.protocol isEqualToString:@"http"] && [source.host isEqualToString:@"127.0.0.1"] &&
        source.port == 4455 && action.navigationType == WKNavigationTypeLinkActivated &&
        !action.shouldPerformDownload && [action.request.HTTPMethod isEqualToString:@"GET"] &&
        isOfficialCodexLoginURL(url)) {
        decide(WKNavigationActionPolicyCancel);
        [self openOfficialLoginInBrowser:url];
        return;
    }
    BOOL local = [url.scheme isEqual:@"http"] && [url.host isEqual:@"127.0.0.1"] && url.port.intValue == 4455;
    if (@available(macOS 11.3, *)) {
        if (action.shouldPerformDownload) {
            BOOL allowed = self.window && webView.window == self.window && webView == self.view &&
                action.sourceFrame.mainFrame && action.targetFrame.mainFrame &&
                [source.protocol isEqualToString:@"http"] && [source.host isEqualToString:@"127.0.0.1"] &&
                source.port == 4455 && action.navigationType == WKNavigationTypeLinkActivated &&
                [action.request.HTTPMethod isEqualToString:@"GET"];
            NSString *workbookID=allowed ? workbookExecution(url,webView.URL) : nil;
            if (workbookID) {
                decide(WKNavigationActionPolicyCancel);
                [self saveWorkbook:action execution:workbookID]; return;
            }
            allowed=allowed && (tableResultID(url) || resultCodeFile(url));
            decide(allowed ? WKNavigationActionPolicyDownload : WKNavigationActionPolicyCancel);
            return;
        }
    }
    decide(local ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (int)inspectOffscreenHome {
    [NSApplication.sharedApplication setActivationPolicy:NSApplicationActivationPolicyProhibited];
    [self createProductView:NSMakeRect(0, 0, 1000, 720)];
    [self loadAppPage];
    NSString *script = @"(() => { const b=document.querySelector('button.start');"
        "return {url:location.href,title:document.title,heading:document.querySelector('h1')?.innerText||'',"
        "button:b?.innerText||'',width:b?.getBoundingClientRect().width||0,"
        "height:b?.getBoundingClientRect().height||0}; })()";
    __block BOOL pending = NO;
    __block NSDictionary *observed = nil;
    NSTimeInterval until = NSProcessInfo.processInfo.systemUptime + 20;
    while (!observed && NSProcessInfo.processInfo.systemUptime < until) {
        if (!pending) {
            pending = YES;
            [self.view evaluateJavaScript:script completionHandler:^(id value, NSError *error) {
                pending = NO;
                if (!error && [value isKindOfClass:NSDictionary.class] &&
                    [value[@"url"] isEqual:[origin stringByAppendingString:@"/"]] &&
                    [value[@"title"] isEqual:@"표 탐색 · 분석 앱"] &&
                    [value[@"heading"] isEqual:@"표 미리보기"] &&
                    [value[@"button"] isEqual:@"이 표로 분석 시작"] &&
                    [value[@"width"] doubleValue] > 0 && [value[@"height"] doubleValue] > 0)
                    observed = value;
            }];
        }
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
    }
    if (!observed || self.view.window != nil) {
        fprintf(stderr, "OFFSCREEN_DOM_UNCONFIRMED\n");
        return 1;
    }
    NSData *json = [NSJSONSerialization dataWithJSONObject:observed options:0 error:nil];
    fwrite(json.bytes, 1, json.length, stdout);
    puts("");
    return 0;
}
- (void)applicationWillTerminate:(NSNotification *)note { [self.codexProvider invalidate]; }
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc == 2 && !strcmp(argv[1], "--check-cli-discovery")) {
            puts(nativeCliStatesJSON().UTF8String);
            return 0;
        }
        Desktop *desktop = [Desktop new];
        if (argc == 2 && !strcmp(argv[1], "--dom-probe")) return [desktop inspectOffscreenHome];
        if (![desktop startServer]) return 1;
        if (argc == 2 && !strcmp(argv[1], "--check")) {
            puts("READY"); fflush(stdout); getchar();
        } else {
            NSApplication *app = NSApplication.sharedApplication;
            app.delegate = desktop;
            [app setActivationPolicy:NSApplicationActivationPolicyRegular];
            [app run];
        }
        [desktop.codexProvider invalidate];
        [desktop.lifetime.fileHandleForWriting closeFile];
        [desktop.bridgeLifetime.fileHandleForWriting closeFile];
        [desktop.server waitUntilExit];
        return desktop.server.terminationStatus;
    }
}
