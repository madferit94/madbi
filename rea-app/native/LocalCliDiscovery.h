// Metadata only. Walk named directories without following directory symlinks.
#import <Foundation/Foundation.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <sys/stat.h>
#include <unistd.h>

static NSString *cliLookupError(int error) {
    return error == ENOENT ? @"not_found" : @"unverified";
}

static NSString *cliEntry(int root, NSString *relative, NSString **link) {
    NSArray<NSString *> *parts = relative.pathComponents;
    int dir = dup(root);
    if (dir < 0) return @"unverified";
    for (NSUInteger i = 0; i + 1 < parts.count; i++) {
        int next = openat(dir, parts[i].fileSystemRepresentation,
                          O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        int error = errno;
        close(dir);
        if (next < 0) return cliLookupError(error);
        dir = next;
    }
    const char *name = parts.lastObject.fileSystemRepresentation;
    struct stat info;
    NSString *status = @"unverified";
    if (fstatat(dir, name, &info, AT_SYMLINK_NOFOLLOW) != 0) {
        status = cliLookupError(errno);
    } else if (S_ISLNK(info.st_mode)) {
        if (link) {
            char bytes[PATH_MAX];
            ssize_t length = readlinkat(dir, name, bytes, sizeof(bytes));
            if (length > 0 && length < sizeof(bytes))
                *link = [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
        }
    } else if (!S_ISREG(info.st_mode)) {
        status = @"not_executable";
    } else if (faccessat(dir, name, X_OK, AT_SYMLINK_NOFOLLOW) == 0) {
        status = @"executable";
    } else if (errno == EACCES) {
        status = @"not_executable";
    }
    close(dir);
    return status;
}

static NSDictionary *localCliDiscovery(NSString *home) {
    NSDictionary *bins = @{@"Codex": @"codex", @"Claude Code": @"claude", @"Antigravity": @"agy"};
    NSMutableDictionary *states = [NSMutableDictionary dictionary];
    int root = open(home.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    for (NSString *provider in bins) {
        NSString *entry = [@".local/bin" stringByAppendingPathComponent:bins[provider]];
        NSString *link = nil;
        NSString *status = root < 0 ? @"unverified" : cliEntry(root, entry, &link);
        if (link) {
            NSString *prefix = [home stringByAppendingString:@"/"];
            // Accept only direct absolute or conventional ../ relative installation links.
            NSString *target = nil;
            if ([link hasPrefix:prefix]) target = [link substringFromIndex:prefix.length];
            else if ([link hasPrefix:@"../"]) target = [@".local/" stringByAppendingString:[link substringFromIndex:3]];
            NSString *claude = @".local/share/claude/versions/";
            BOOL known = [provider isEqual:@"Codex"] && [target isEqual:@".local/lib/node_modules/@openai/codex/bin/codex.js"];
            if ([provider isEqual:@"Claude Code"] && [target hasPrefix:claude]) {
                NSString *version = [target substringFromIndex:claude.length];
                known = [version rangeOfString:@"\\A[0-9]+\\.[0-9]+\\.[0-9]+\\z" options:NSRegularExpressionSearch].location != NSNotFound;
            }
            if (known) status = cliEntry(root, target, NULL);
        }
        states[provider] = status;
    }
    if (root >= 0) close(root);
    return states;
}
