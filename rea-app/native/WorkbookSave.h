#import <AppKit/AppKit.h>
#import <CommonCrypto/CommonDigest.h>

// Save either an edited workbook from the home page or a result from its analysis.
static NSString *workbookExecution(NSURL *destination, NSURL *page) {
    NSURLComponents *url=[NSURLComponents componentsWithURL:destination resolvingAgainstBaseURL:NO];
    if (![url.scheme isEqual:@"http"] || ![url.host isEqual:@"127.0.0.1"] || ![url.port isEqual:@4455] ||
        url.user || url.password || url.fragment) return nil;
    if ([page.absoluteString isEqual:@"http://127.0.0.1:4455/"]) {
        NSString *prefix=@"/api/workbooks/revisions/";
        if (url.query || ![url.percentEncodedPath hasPrefix:prefix]) return nil;
        NSString *revision=[url.percentEncodedPath substringFromIndex:prefix.length];
        NSUUID *uuid=[[NSUUID alloc] initWithUUIDString:revision];
        return [uuid.UUIDString.lowercaseString isEqual:revision] ? revision : nil;
    }
    if (![url.percentEncodedPath isEqual:@"/api/workbooks/export"] ||
        (url.queryItems.count!=2 && url.queryItems.count!=3)) return nil;
    NSMutableDictionary *ids=[NSMutableDictionary dictionary];
    for (NSURLQueryItem *item in url.queryItems) {
        if (![@[@"analysisId",@"executionId",@"companionId"] containsObject:item.name] || !item.value || ids[item.name]) return nil;
        NSUUID *uuid=[[NSUUID alloc] initWithUUIDString:item.value];
        if (![uuid.UUIDString.lowercaseString isEqual:item.value]) return nil;
        ids[item.name]=item.value;
    }
    if (!ids[@"analysisId"] || !ids[@"executionId"] || [ids[@"executionId"] isEqual:ids[@"companionId"]]) return nil;
    NSString *expected=[@"/analysis/" stringByAppendingString:ids[@"analysisId"]];
    if (![page.path isEqual:expected]) return nil;
    // The caller names the file madbi-<this>.madbi; a two-run file is told apart by "pair-".
    return ids[@"companionId"] ? [NSString stringWithFormat:@"pair-%@-%@",ids[@"executionId"],ids[@"companionId"]]
        : ids[@"executionId"];
}
static NSString *const workbookClickScript =
@"let selected=null; addEventListener('click',e=>{selected=null;const a=e.target.closest?.('a[download]');"
"if(!e.isTrusted || !a)return;"
"if(a.hasAttribute('data-workbook-revision')){const id=a.dataset.workbookRevision;"
"if(location.href==='http://127.0.0.1:4455/' && a.closest('section[aria-label=\"열린 워크북\"]') &&"
"/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) && a.download==='madbi-'+id+'.madbi' &&"
"a.href===location.origin+'/api/workbooks/revisions/'+id)selected=a.href;return;}"
"const pair=a.closest('[data-paired-execution][data-pinned-execution]');"
"if(pair){const path=location.pathname,cur=pair.dataset.pairedExecution,pin=pair.dataset.pinnedExecution;"
"const section=pair.closest('.table-question');"
"if(path.startsWith('/analysis/') && section?.querySelector(':scope > [data-execution-id]')?.dataset.executionId===cur &&"
"a.download==='madbi-pair-'+cur+'-'+pin+'.madbi' && a.href===location.origin+'/api/workbooks/export?'+"
"new URLSearchParams({analysisId:path.slice(10),executionId:cur,companionId:pin}))selected=a.href;return;}"
"const result=a.closest('.table-question > [data-execution-id]');"
"if(!result || new URL(a.href).searchParams.has('companionId'))return;const id=result.dataset.executionId;"
"if(a.download==='madbi-'+id+'.madbi' && new URL(a.href).searchParams.get('executionId')===id)selected=a.href;},true);"
"globalThis.takeWorkbookLink=url=>{const match=selected===url;selected=null;return match;};";

// WebKit's original navigation is cancelled. Issue one same-origin request
// from the originating frame and stop reading on a size or integrity mismatch.
static NSString *const readWorkbookScript =
@"if(!globalThis.takeWorkbookLink(url))return null;"
"const res=await fetch(url,{mode:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});"
"const h=res.headers,n=Number(h.get('Content-Length')),digest=h.get('X-MadBI-Workbook-SHA256');"
"if(res.status!==200 || res.url!==url || h.get('Content-Type')?.split(';')[0]!=='application/octet-stream' ||"
"h.get('Content-Disposition')!=='attachment; filename=\"'+filename+'\"' || !Number.isInteger(n) || n<1 || n>1048576 ||"
"!/^[a-f0-9]{64}$/.test(digest))throw Error();"
"const bytes=new Uint8Array(n),reader=res.body.getReader();let pos=0;"
"while(true){const {done,value}=await reader.read();if(done)break;if(pos+value.length>n){await reader.cancel();throw Error();}"
"bytes.set(value,pos);pos+=value.length;}if(pos!==n)throw Error();"
"let text='';for(let i=0;i<n;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));"
"return {digest,bytes:btoa(text)};";

static NSData *verifiedWorkbookBytes(id response) {
    if (![response isKindOfClass:NSDictionary.class]) return nil;
    NSString *encoded=response[@"bytes"], *digest=response[@"digest"];
    if (![encoded isKindOfClass:NSString.class] || encoded.length>1398104 ||
        ![digest isKindOfClass:NSString.class] || digest.length!=64) return nil;
    NSData *bytes=[[NSData alloc] initWithBase64EncodedString:encoded options:0];
    if (!bytes.length || bytes.length>1048576) return nil;
    unsigned char hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(bytes.bytes,(CC_LONG)bytes.length,hash);
    NSMutableString *actual=[NSMutableString stringWithCapacity:64];
    for (NSUInteger i=0;i<sizeof(hash);i++) [actual appendFormat:@"%02x",hash[i]];
    return [digest isEqual:actual] ? bytes : nil;
}
