#import <AppKit/AppKit.h>

// AppKit 回调都在主线程执行。整台 Mac 共享一组指针监听与一个面板，
// 鼠标静止时无需每屏轮询。只观测鼠标，不监听其他应用的按键或按下内容。
extern void tm_request_panel(void);
extern void tm_state(bool expanded, bool keyboard, bool quota, bool memoEnabled, bool quotaEnabled);
static NSString *const notchQuotaPreference = @"notch.lastSelectedQuota";
static BOOL showQuota, memoEnabled, quotaEnabled;

extern void tm_release_panel(void);

// 普通应用窗口在其他应用的全屏空间内可能被系统隐藏。独立非激活面板
// 接管 Tauri 的内容视图，键盘唤起时才主动获取输入焦点。
void tm_close(void);
@interface TrueMemoryPanel : NSPanel
@end
@implementation TrueMemoryPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (void)cancelOperation:(id)sender { tm_close(); }
- (void)performClose:(id)sender { tm_close(); }
@end

static TrueMemoryPanel *panel;
static __weak NSWindow *previousWindow;
static __weak NSResponder *previousResponder;
static __weak NSView *host;
static __weak NSView *browser;
static NSTimer *idleTimer;
static id globalMonitor, localMonitor, motionMonitor, screenObserver, spaceObserver;
static NSTimer *motionTimer;
static NSTimer *hoverTimer, *exitTimer, *hideTimer;
static NSScreen *activeScreen, *hoverScreen;
static BOOL enabled, expanded, keyboard, entered, suppressed, reversing;
static NSTimeInterval delay;

static NSScreen *screenAt(NSPoint p) {
    for (NSScreen *screen in NSScreen.screens) {
        if (NSPointInRect(p,screen.frame) || (p.y==NSMaxY(screen.frame) && p.x>=NSMinX(screen.frame) && p.x<NSMaxX(screen.frame))) {
            return screen;
        }
    }
    return nil;
}

static NSScreen *pointerScreen(void) {
    return screenAt(NSEvent.mouseLocation);
}

static BOOL hotAt(NSScreen *screen, NSPoint p) {
    return screen && fabs(p.x-NSMidX(screen.frame)) <= 80 &&
        p.y >= NSMaxY(screen.frame)-4 && p.y <= NSMaxY(screen.frame);
}

static NSRect bounds(NSScreen *screen) {
    NSRect frame=screen.frame;
    CGFloat inset=0;
    if (@available(macOS 12.0,*)) {
        inset=screen.safeAreaInsets.top;
    }
    return NSMakeRect(round(NSMidX(frame)-240),NSMaxY(frame)-inset-284,480,284);
}

static BOOL inside(void) {
    if (!activeScreen) {
        return NO;
    }
    NSRect region=bounds(activeScreen);
    region.size.height=NSMaxY(activeScreen.frame)-region.origin.y;
    NSPoint point=NSEvent.mouseLocation;
    return NSPointInRect(point,region) || hotAt(activeScreen,point);
}

static void cancelHover(void) {
    [hoverTimer invalidate];
    hoverTimer=nil;
    hoverScreen=nil;
}

static void scheduleRelease(void) {
    [idleTimer invalidate];
    // 频繁进出时复用已加载的日历，闲置后归还视图再释放 WebKit 资源。
    idleTimer=[NSTimer scheduledTimerWithTimeInterval:15 repeats:NO block:^(NSTimer * __unused t) {
        if (!expanded && panel) {
            NSView *content=browser;
            [content removeFromSuperview];
            [host addSubview:content];
            browser=nil;
            panel=nil;
            host=nil;
            tm_release_panel();
        }
    }];
}

static void animateVisibility(BOOL visible) {
    if (!panel) {
        return;
    }
    CGFloat target=visible ? 1.0 : 0.0;
    if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
        panel.alphaValue=target;
        return;
    }
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
        context.duration=visible ? 0.15 : 0.18;
        panel.animator.alphaValue=target;
    } completionHandler:nil];
}

static void closePanel(BOOL fromExit) {
    cancelHover();
    [exitTimer invalidate];
    exitTimer=nil;
    if (!expanded) {
        return;
    }
    expanded=NO;
    suppressed=YES;
    reversing=fromExit;
    // 由 orderOut 结束非激活面板的键盘会话；直接 resignKeyWindow
    // 会留下 AppKit 的临时焦点状态，导致返回设置页后首个操作失效。
    BOOL restore=panel.isKeyWindow && previousWindow.isVisible;
    panel.ignoresMouseEvents=YES;
    tm_state(false,false,false,memoEnabled,quotaEnabled);
    animateVisibility(NO);
    // 等待 AppKit 淡出结束，快速移回只反向动画，不重建窗口。
    [hideTimer invalidate];
    hideTimer=[NSTimer scheduledTimerWithTimeInterval:0.20 repeats:NO block:^(NSTimer * __unused t) {
        [panel orderOut:nil];
        if (restore && NSApp.active && previousWindow.isVisible &&
            (!NSApp.keyWindow || NSApp.keyWindow==previousWindow)) {
            [previousWindow makeKeyAndOrderFront:nil];
            if (previousResponder) {
                [previousWindow makeFirstResponder:previousResponder];
            }
        }
        previousWindow=nil;
        previousResponder=nil;
        scheduleRelease();
        reversing=NO;
        activeScreen=nil;
    }];
}

static void present(void) {
    if (!expanded || !activeScreen || !panel) {
        return;
    }
    [panel setFrame:bounds(activeScreen) display:YES];
    panel.ignoresMouseEvents=NO;
    if (!panel.visible) {
        panel.alphaValue=0;
    }
    [panel orderFrontRegardless];
    animateVisibility(YES);
    [browser setNeedsDisplay:YES];
    [panel displayIfNeeded];
    if (keyboard) {
        previousWindow=NSApp.keyWindow ?: NSApp.mainWindow;
        previousResponder=previousWindow.firstResponder;
        [panel makeFirstResponder:browser];
        [panel makeKeyAndOrderFront:nil];
    }
    tm_state(true,keyboard,showQuota,memoEnabled,quotaEnabled);
}

static void trackMotion(NSPoint point);

// 静止时只等首个移动事件。接近感应区、悬停计时和展开期间也逐事件处理，
// 避免短暂移出又移回时沿用旧的悬停起点。
static void listenForMotion(void) {
    [motionTimer invalidate];
    motionTimer=nil;
    if (enabled && !motionMonitor) {
        motionMonitor=[NSEvent addGlobalMonitorForEventsMatchingMask:NSEventMaskMouseMoved handler:^(NSEvent * __unused e) {
            trackMotion(NSEvent.mouseLocation);
        }];
    }
}

// 高回报率鼠标每秒可产生数百次跨应用唤醒。远离刘海时仅在连续移动期间
// 每 50 ms 检查一次位置，不论连接几块屏幕都只使用一个计时器。
static void sampleMotion(NSPoint start) {
    if (motionTimer || !motionMonitor) return;
    [NSEvent removeMonitor:motionMonitor];
    motionMonitor=nil;
    __block NSPoint last=start;
    motionTimer=[NSTimer timerWithTimeInterval:0.05 repeats:YES block:^(NSTimer * __unused t) {
        NSPoint point=NSEvent.mouseLocation;
        if (NSEqualPoints(point,last) || NSEvent.pressedMouseButtons) {
            listenForMotion();
            return;
        }
        last=point;
        trackMotion(point);
    }];
    [NSRunLoop.mainRunLoop addTimer:motionTimer forMode:NSRunLoopCommonModes];
}

static void openPanel(NSScreen *screen, BOOL byKey, BOOL forceQuota) {
    listenForMotion();
    cancelHover();
    [idleTimer invalidate];
    [hideTimer invalidate];
    [exitTimer invalidate];
    exitTimer=nil;
    activeScreen=screen ?: NSScreen.mainScreen;
    // 首次使用默认日历。额度快捷键只覆盖本次打开，不改变手动选择。
    showQuota=quotaEnabled && (!memoEnabled || forceQuota || [NSUserDefaults.standardUserDefaults boolForKey:notchQuotaPreference]);
    expanded=YES;
    keyboard=byKey;
    reversing=suppressed=NO;
    entered=inside();
    if (panel) {
        present();
    } else {
        tm_request_panel();
    }
}

static void trackClick(NSEvent *event) {
    if (!enabled) return;
    listenForMotion();
    if (expanded && (!inside() || (event.window != panel && !NSPointInRect(NSEvent.mouseLocation,panel.frame)))) {
        closePanel(NO);
    }
    cancelHover();
}

static void trackMotion(NSPoint point) {
    if (!enabled) return;
    if (expanded) {
        if (inside()) {
            entered=YES;
            [exitTimer invalidate];
            exitTimer=nil;
        } else if (entered && !exitTimer) {
            exitTimer=[NSTimer scheduledTimerWithTimeInterval:0.30 repeats:NO block:^(NSTimer * __unused t) {
                exitTimer=nil;
                if (!inside()) {
                    closePanel(YES);
                }
            }];
        }
        return;
    }
    if (reversing && inside()) {
        openPanel(activeScreen,NO,NO);
        return;
    }
    NSScreen *screen=screenAt(point);
    // 在实际 160 × 4 感应区外围提前切回监听，感应范围和用户设置的延时不变。
    if (reversing || (screen && NSMaxY(screen.frame)-point.y <= 40 && fabs(point.x-NSMidX(screen.frame)) <= 160)) {
        listenForMotion();
    } else {
        sampleMotion(point);
    }
    if (!hotAt(screen,point)) {
        cancelHover();
        suppressed=NO;
        return;
    }
    if (suppressed || hoverScreen==screen) {
        return;
    }
    cancelHover();
    hoverScreen=screen;
    hoverTimer=[NSTimer scheduledTimerWithTimeInterval:delay repeats:NO block:^(NSTimer * __unused t) {
        NSScreen *target=hoverScreen;
        cancelHover();
        NSPoint p=NSEvent.mouseLocation;
        if (enabled && target==screenAt(p) && hotAt(target,p)) {
            openPanel(target,NO,NO);
        }
    }];
}

void tm_configure(bool on, unsigned int millis, bool memo, bool quota) {
    if (memoEnabled!=memo || quotaEnabled!=quota) {
        closePanel(NO);
        reversing=NO;
    }
    memoEnabled=memo;
    quotaEnabled=quota;
    enabled=on;
    delay=millis/1000.0;
    cancelHover();
    if (!enabled) {
        closePanel(NO);
        reversing=NO;
        [motionTimer invalidate];
        motionTimer=nil;
        if (motionMonitor) {
            [NSEvent removeMonitor:motionMonitor];
            motionMonitor=nil;
        }
        if (globalMonitor) {
            [NSEvent removeMonitor:globalMonitor];
            globalMonitor=nil;
        }
        if (localMonitor) {
            [NSEvent removeMonitor:localMonitor];
            localMonitor=nil;
        }
        return;
    }
    if (!screenObserver) {
        screenObserver=[NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification object:nil queue:nil usingBlock:^(NSNotification * __unused note) {
            closePanel(NO);
            reversing=NO;
        }];
        spaceObserver=[NSWorkspace.sharedWorkspace.notificationCenter addObserverForName:NSWorkspaceActiveSpaceDidChangeNotification object:nil queue:nil usingBlock:^(NSNotification * __unused note) {
            closePanel(NO);
        }];
    }
    if (!localMonitor) {
        listenForMotion();
        NSEventMask mask=NSEventMaskLeftMouseDown|NSEventMaskRightMouseDown|NSEventMaskOtherMouseDown;
        globalMonitor=[NSEvent addGlobalMonitorForEventsMatchingMask:mask handler:^(NSEvent *e){trackClick(e);}];
        localMonitor=[NSEvent addLocalMonitorForEventsMatchingMask:mask|NSEventMaskMouseMoved handler:^NSEvent *(NSEvent *e){
            if (e.type==NSEventTypeMouseMoved) trackMotion(NSEvent.mouseLocation);
            else trackClick(e);
            return e;
        }];
    }
}

// 已展开日历时直接切换左栏，不重复开关非激活窗口。
void tm_quota(void) {
    if (!enabled || !quotaEnabled) return;
    if (expanded && showQuota) {
        closePanel(NO);
        return;
    }
    if (expanded) {
        showQuota=YES;
        tm_state(true,keyboard,true,memoEnabled,quotaEnabled);
    } else {
        openPanel(pointerScreen(),YES,YES);
    }
}
void tm_quota_view(bool quota) {
    // 仅点击左栏页签会进入此处。即使点击后立刻收起，也保存选择。
    [NSUserDefaults.standardUserDefaults setBool:quota forKey:notchQuotaPreference];
    if (expanded) showQuota=quota;
}

void tm_toggle(void) {
    if (expanded) {
        closePanel(NO);
    } else if (enabled) {
        openPanel(pointerScreen(),YES,NO);
    }
}

void tm_close(void) {
    closePanel(NO);
}

// 极速备忘必须在其他应用的全屏空间接收键盘，不能激活主窗口所在的桌面。
// Tauri 仍拥有隐藏的宿主窗口，面板只在本次编辑期间托管 WKWebView。
extern void tm_quick_blur(void);
extern void tm_release_tools(bool reopen);
extern void tm_tools_home(void);
void tm_hide_tools(void);
@interface TrueMemoryQuickPanel : NSPanel
@property BOOL tools;
@property BOOL pinned;
@end
@implementation TrueMemoryQuickPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (void)resignKeyWindow {
    [super resignKeyWindow];
    // 切换输入法、日期选择器或立即再次唤起时，等 AppKit 完成本轮焦点转移。
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self.visible && !self.isKeyWindow && NSApp.keyWindow.parentWindow!=self) {
            if (!self.tools) tm_quick_blur();
            else if (!self.pinned) tm_hide_tools();
        }
    });
}
@end

// 两个浮窗各自持有宿主和焦点状态，固定工具箱时仍能独立唤起极速备忘。
static TrueMemoryQuickPanel *quickPanel, *toolsPanel;
static NSTimer *toolsExpiry;

// 可见的窗口是托管 WebView 的 NSPanel。以它的中心缩放，边缘处收回到当前屏幕可用范围。
void tm_tools_layout(uint8_t mode) {
    if (!toolsPanel) return;
    NSRect area=(toolsPanel.screen ?: pointerScreen() ?: NSScreen.mainScreen).visibleFrame;
    NSSize size=NSMakeSize(528,80); // 菜单 52pt，下方快捷键提示 28pt。
    if (toolsPanel.visible && mode) {
        size=mode==1 ? NSMakeSize(870,512) : NSMakeSize(960,620);
    }
    size.width=MIN(size.width,NSWidth(area));
    size.height=MIN(size.height,NSHeight(area));
    NSRect frame=toolsPanel.frame;
    if (NSEqualSizes(size,frame.size)) return;
    CGFloat x=round(NSMidX(frame)-size.width/2);
    CGFloat y=round(NSMidY(frame)-size.height/2);
    x=MIN(MAX(x,NSMinX(area)),NSMaxX(area)-size.width);
    y=MIN(MAX(y,NSMinY(area)),NSMaxY(area)-size.height);
    [toolsPanel setFrame:NSMakeRect(x,y,size.width,size.height) display:YES];
    [toolsPanel invalidateShadow];
}

static void cancelToolsExpiry(void) {
    [toolsExpiry invalidate];
    toolsExpiry=nil;
}

// 保留原 WebView 而不序列化任何工具输入。仅在真正关闭时计时，重复失焦不延长保留期。
void tm_hide_tools(void) {
    if (!toolsPanel.visible) return;
    [toolsPanel orderOut:nil];
    // 再次唤起时先显示横条，保留后台各工具的输入，避免直接暴露上次的 JWT。
    tm_tools_layout(0);
    tm_tools_home();
    cancelToolsExpiry();
    toolsExpiry=[NSTimer timerWithTimeInterval:120 repeats:NO block:^(NSTimer *timer) {
        if (timer!=toolsExpiry || toolsPanel.visible) return;
        toolsExpiry=nil;
        tm_release_tools(false);
    }];
    [NSRunLoop.mainRunLoop addTimer:toolsExpiry forMode:NSRunLoopCommonModes];
}

void tm_tools_pin(bool pinned) { toolsPanel.pinned=pinned; }

void tm_drag_quick(void) {
    // WebView 已移动到面板，拖动隐藏的宿主窗口不会移动可见内容。
    NSEvent *event=NSApp.currentEvent;
    if ((event.window==quickPanel || event.window==toolsPanel) && event.type==NSEventTypeLeftMouseDown) {
        [event.window performWindowDragWithEvent:event];
    }
}

static void presentQuick(NSWindow *owner, NSView *input, BOOL tools) {
    TrueMemoryQuickPanel *target=tools ? toolsPanel : quickPanel;
    if (tools && target) {
        if (target.visible) {
            tm_hide_tools();
            return;
        }
        // 睡眠唤醒时快捷键可能早于定时器到达，过期内容不能重新出现在屏幕上。
        BOOL expired=toolsExpiry && toolsExpiry.fireDate.timeIntervalSinceNow<=0;
        cancelToolsExpiry();
        if (expired) {
            tm_release_tools(true);
            return;
        }
    }
    if (!target) {
        NSWindowStyleMask mask=NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel;
        TrueMemoryQuickPanel *floating=[[TrueMemoryQuickPanel alloc]
            initWithContentRect:owner.contentView.bounds styleMask:mask
            backing:NSBackingStoreBuffered defer:NO];
        target=floating;
        floating.tools=tools;
        if (tools) toolsPanel=floating;
        else quickPanel=floating;
        floating.releasedWhenClosed=NO;
        floating.hidesOnDeactivate=NO;
        floating.floatingPanel=YES;
        floating.collectionBehavior=owner.collectionBehavior;
        floating.level=owner.level;
        floating.backgroundColor=NSColor.clearColor;
        floating.opaque=NO;
        floating.hasShadow=YES;
        floating.movableByWindowBackground=YES;
        floating.animationBehavior=NSWindowAnimationBehaviorNone;
        floating.title=tools ? @"极速工具箱" : @"极速备忘";
        __weak NSView *container=input.superview;
        [input removeFromSuperview];
        input.frame=floating.contentView.bounds;
        input.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;
        input.hidden=NO;
        [floating.contentView addSubview:input];
        floating.initialFirstResponder=input;
        // 关闭宿主时先归还视图，避免留下孤立的面板或过期计时器。
        NSNotificationCenter *center=NSNotificationCenter.defaultCenter;
        __block id observer=[center addObserverForName:NSWindowWillCloseNotification object:owner
            queue:nil usingBlock:^(NSNotification * __unused note) {
                [NSNotificationCenter.defaultCenter removeObserver:observer];
                observer=nil;
                [floating orderOut:nil];
                [input removeFromSuperview];
                [container addSubview:input];
                if (quickPanel==floating) quickPanel=nil;
                if (toolsPanel==floating) {
                    cancelToolsExpiry();
                    toolsPanel=nil;
                }
            }];
    }
    NSRect area=(pointerScreen() ?: NSScreen.mainScreen).visibleFrame;
    NSSize size=target.frame.size;
    [target setFrameOrigin:NSMakePoint(round(NSMidX(area)-size.width/2),round(NSMidY(area)-size.height/2))];
    [target orderFrontRegardless];
    [target makeKeyAndOrderFront:nil];
    [target makeFirstResponder:input];
}

void tm_attach(void *raw, void *webview, uint8_t kind) {
    NSWindow *window=(__bridge NSWindow *)raw;
    window.collectionBehavior=NSWindowCollectionBehaviorCanJoinAllSpaces |
        NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorStationary |
        NSWindowCollectionBehaviorIgnoresCycle;
    window.level=NSPopUpMenuWindowLevel;
    window.acceptsMouseMovedEvents=YES;
    window.backgroundColor=NSColor.clearColor;
    window.opaque=NO;
    if (kind) {
        presentQuick(window, (__bridge NSView *)webview, kind==2);
        return;
    }
    NSView *content=(__bridge NSView *)webview;
    host=content.superview;
    browser=content;
    // 主窗口内预览使用普通面板，避免同一应用内部借用跨应用键盘会话。
    NSWindowStyleMask mask=NSWindowStyleMaskBorderless;
    if (!NSApp.active || !NSApp.mainWindow.isVisible) {
        mask|=NSWindowStyleMaskNonactivatingPanel;
    }
    panel=[[TrueMemoryPanel alloc] initWithContentRect:NSMakeRect(0,0,480,284)
        styleMask:mask
        backing:NSBackingStoreBuffered defer:NO];
    panel.releasedWhenClosed=NO;
    panel.hidesOnDeactivate=NO;
    panel.floatingPanel=YES;
    panel.becomesKeyOnlyIfNeeded=YES;
    panel.collectionBehavior=window.collectionBehavior;
    panel.level=NSPopUpMenuWindowLevel;
    panel.acceptsMouseMovedEvents=YES;
    panel.backgroundColor=NSColor.clearColor;
    panel.contentView.wantsLayer=YES;
    content.wantsLayer=YES;
    panel.opaque=NO;
    panel.hasShadow=NO;
    panel.animationBehavior=NSWindowAnimationBehaviorNone;
    panel.title=@"刘海待办";
    // 保留 Tauri 原有根视图，在 NSPanel 内单独托管 WKWebView，避免根视图处于隐藏状态。
    [content removeFromSuperview];
    content.frame=panel.contentView.bounds;
    content.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;
    content.hidden=NO;
    [panel.contentView addSubview:content];
    [panel.contentView layoutSubtreeIfNeeded];
    if (expanded) {
        present();
    } else {
        scheduleRelease();
    }
}
