#import <AppKit/AppKit.h>

// A document-start script in a private WKContentWorld. Consume exactly one
// snapshot of a trusted click, including the CSS color and on-screen row order.
static NSString *const chartClickScript =
@"let pending=null; addEventListener('click', e=>{pending=null;"
"const b=e.target.closest?.('button'); if(!e.isTrusted || b?.textContent!=='차트 PNG 저장')return;"
"const root=b.closest('.table-question > [data-execution-id]'), f=root?.querySelector('figure');"
"if(!f || !f.getClientRects().length || f.dataset.executionId!==root.dataset.executionId)return;"
"const rows=Array.from(f.querySelectorAll('li'),li=>{const [l,v]=li.querySelectorAll('span'),"
"s=li.querySelector('svg'), r=s.querySelector('rect'), z=s.querySelector('line'), box=s.viewBox.baseVal;"
"return {label:l.textContent,value:v.textContent,viewBox:[box.x,box.y,box.width,box.height],"
"rect:['x','y','width','height'].map(k=>r[k].baseVal.value),zero:['x1','y1','x2','y2'].map(k=>z[k].baseVal.value),"
"fill:getComputedStyle(r).fill,stroke:getComputedStyle(z).stroke};});"
"pending={executionId:f.dataset.executionId,caption:f.querySelector('figcaption').textContent,rows};},true);"
"globalThis.consumeChart=()=>{const p=pending;pending=null;return p;};";

static BOOL chartText(id text, NSUInteger limit) {
    return [text isKindOfClass:NSString.class] && [text length] && [text length]<=limit;
}
static BOOL chartNumber(id value) {
    return [value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value)!=CFBooleanGetTypeID() && isfinite([value doubleValue]);
}
static NSColor *chartColor(NSString *css) {
    if ([css isEqual:@"rgb(35, 102, 88)"]) return [NSColor colorWithSRGBRed:35/255. green:102/255. blue:88/255. alpha:1];
    if ([css isEqual:@"rgb(107, 83, 135)"]) return [NSColor colorWithSRGBRed:107/255. green:83/255. blue:135/255. alpha:1];
    return nil;
}
static BOOL validChart(id payload) {
    if (![payload isKindOfClass:NSDictionary.class] || [payload count]!=5 ||
        !chartNumber(payload[@"version"]) || ![payload[@"version"] isEqual:@1] ||
        !chartText(payload[@"executionId"],36) || ![[NSUUID alloc] initWithUUIDString:payload[@"executionId"]] ||
        !chartText(payload[@"caption"],2048)) return NO;
    NSArray *columns=payload[@"columns"], *rows=payload[@"rows"];
    if (![columns isKindOfClass:NSArray.class] || columns.count!=2 || !chartText(columns[0],512) ||
        !chartText(columns[1],512) || ![payload[@"caption"] hasSuffix:[@" · " stringByAppendingString:[columns componentsJoinedByString:@" / "]]] ||
        ![rows isKindOfClass:NSArray.class] || !rows.count || rows.count>100) return NO;
    for (NSDictionary *row in rows) {
        if (![row isKindOfClass:NSDictionary.class] || row.count!=7 || !chartText(row[@"label"],2048) ||
            !chartText(row[@"value"],128) || !chartColor(row[@"fill"]) || ![row[@"fill"] isEqual:row[@"stroke"]] ||
            ![row[@"viewBox"] isEqual:@[@0,@0,@100,@10]] || ![row[@"zero"] isEqual:@[@50,@0,@50,@10]]) return NO;
        NSArray *rect=row[@"rect"];
        if (![rect isKindOfClass:NSArray.class] || rect.count!=4) return NO;
        for (id n in rect) if (!chartNumber(n)) return NO;
        double x=[rect[0] doubleValue], w=[rect[2] doubleValue];
        if (x<0 || x>50 || w<0 || w>50 || (x!=50 && fabs(x+w-50)>0.0001) ||
            ![rect[1] isEqual:@2] || ![rect[3] isEqual:@6]) return NO;
    }
    return YES;
}

static CGFloat chartTextHeight(NSString *s, CGFloat width, NSDictionary *attrs) {
    return ceil([s boundingRectWithSize:NSMakeSize(width,CGFLOAT_MAX) options:NSStringDrawingUsesLineFragmentOrigin|NSStringDrawingUsesFontLeading attributes:attrs].size.height)+4;
}
static NSData *chartPNG(NSDictionary *p) {
    if (!validChart(p)) return nil;
    NSMutableParagraphStyle *style=[NSMutableParagraphStyle new];
    style.lineBreakMode=NSLineBreakByCharWrapping;
    NSDictionary *attrs=@{NSFontAttributeName:[NSFont systemFontOfSize:16],NSForegroundColorAttributeName:NSColor.blackColor,NSParagraphStyleAttributeName:style};
    CGFloat titleHeight=chartTextHeight(p[@"caption"],960,attrs),height=40+titleHeight;
    NSMutableArray *heights=[NSMutableArray array];
    for (NSDictionary *r in p[@"rows"]) {
        CGFloat h=MAX(32,MAX(chartTextHeight(r[@"label"],298,attrs),chartTextHeight(r[@"value"],210,attrs))+8);
        height+=h; [heights addObject:@(h)];
    }
    if (height>8192) return nil;
    NSBitmapImageRep *bitmap=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:1000 pixelsHigh:height bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    if (!bitmap) return nil;
    NSGraphicsContext *ctx=[NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    if (!ctx) return nil;
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext=ctx;
    [NSColor.whiteColor setFill]; NSRectFill(NSMakeRect(0,0,1000,height));
    CGFloat y=height-20-titleHeight;
    [p[@"caption"] drawInRect:NSMakeRect(20,y,960,titleHeight) withAttributes:attrs];
    NSUInteger i=0;
    for (NSDictionary *r in p[@"rows"]) {
        CGFloat h=[heights[i++] doubleValue]; y-=h;
        [r[@"label"] drawInRect:NSMakeRect(20,y,298,h-4) withAttributes:attrs];
        [r[@"value"] drawInRect:NSMakeRect(770,y,210,h-4) withAttributes:attrs];
        NSArray *rect=r[@"rect"];
        [chartColor(r[@"fill"]) setFill];
        NSRectFill(NSMakeRect(330+4.2*[rect[0] doubleValue],y+h/2-3,4.2*[rect[2] doubleValue],6));
        NSRectFill(NSMakeRect(540,y+h/2-5,1,10));
    }
    [NSGraphicsContext restoreGraphicsState];
    return [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
}
