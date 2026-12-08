#ifndef MADBI_APP_CODEX_PROVIDER_H
#define MADBI_APP_CODEX_PROVIDER_H

#import <Foundation/Foundation.h>
#include <sys/types.h>

NS_ASSUME_NONNULL_BEGIN

@interface MadBIAppCodexProvider : NSObject
@property(nonatomic,readonly) NSString *socketPath;
@property(nonatomic,readonly) NSDictionary<NSString *,NSString *> *serverEnvironment;
- (BOOL)attachServerPID:(pid_t)pid;
- (void)invalidate;
@end

MadBIAppCodexProvider * _Nullable MadBIStartCodexProvider(void);

NS_ASSUME_NONNULL_END
#endif
