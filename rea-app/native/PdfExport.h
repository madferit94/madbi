#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

// WebKit prints the same Korean text and SVG paths the notebook renders.
// Print to a fresh temporary file first, then move it without replacing any existing file.
@interface MadbiPDFJob : NSObject
+ (void)finished:(NSPrintOperation *)op success:(BOOL)success context:(void *)context;
@end
@implementation MadbiPDFJob
+ (void)finished:(NSPrintOperation *)op success:(BOOL)success context:(void *)context {
    void (^finish)(BOOL) = CFBridgingRelease(context);
    dispatch_async(dispatch_get_main_queue(), ^{ finish(success); });
}
@end

static void writeMadbiPDF(WKWebView *view, NSURL *destination, void (^done)(BOOL)) {
    NSURL *temp = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:
        [NSUUID.UUID.UUIDString stringByAppendingPathExtension:@"pdf"]]];
    NSPrintInfo *info = [NSPrintInfo.sharedPrintInfo copy];
    info.paperSize = NSMakeSize(595.28,841.89);
    info.leftMargin = info.rightMargin = info.topMargin = info.bottomMargin = 36;
    info.horizontalPagination = NSPrintingPaginationModeFit;
    info.verticalPagination = NSPrintingPaginationModeAutomatic;
    info.verticallyCentered = NO;
    info.jobDisposition = NSPrintSaveJob;
    info.dictionary[NSPrintJobSavingURL] = temp;
    NSPrintOperation *op = [view printOperationWithPrintInfo:info];
    op.showsPrintPanel = NO;
    op.showsProgressPanel = NO;
    op.canSpawnSeparateThread = YES;
    void (^finish)(BOOL) = ^(BOOL printed) {
        NSFileManager *files = NSFileManager.defaultManager;
        BOOL ok = printed && [files moveItemAtURL:temp toURL:destination error:nil];
        [files removeItemAtURL:temp error:nil];
        done(ok);
    };
    [op runOperationModalForWindow:view.window delegate:[MadbiPDFJob class]
        didRunSelector:@selector(finished:success:context:) contextInfo:(__bridge_retained void *)[finish copy]];
}
