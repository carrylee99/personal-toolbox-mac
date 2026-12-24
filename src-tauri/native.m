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
static id globalMonitor, localMonitor, screenObserver, spaceObserver;
static NSTimer *hoverTimer, *exitTimer, *hideTimer;
static NSScreen *activeScreen, *hoverScreen;
static BOOL enabled, expanded, keyboard, entered, suppressed, reversing;
static NSTimeInterval delay;

static NSScreen *pointerScreen(void) {
    NSPoint p = NSEvent.mouseLocation;
    for (NSScreen *screen in NSScreen.screens) {
        if (NSPointInRect(p,screen.frame) || (p.y==NSMaxY(screen.frame) && p.x>=NSMinX(screen.frame) && p.x<NSMaxX(screen.frame))) {
            return screen;
        }
    }
    return nil;
}

static BOOL hot(NSScreen *screen) {
    NSPoint p = NSEvent.mouseLocation;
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
    return NSPointInRect(NSEvent.mouseLocation,region) || hot(activeScreen);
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

static void openPanel(NSScreen *screen, BOOL byKey, BOOL forceQuota) {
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

static void track(NSEvent *event) {
    if (!enabled) {
        return;
    }
    if (event.type!=NSEventTypeMouseMoved) {
        if (expanded && (!inside() || (event.window != panel && !NSPointInRect(NSEvent.mouseLocation,panel.frame)))) {
            closePanel(NO);
        }
        cancelHover();
        return;
    }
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
    NSScreen *screen=pointerScreen();
    if (!hot(screen)) {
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
        if (enabled && target==pointerScreen() && hot(target)) {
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
        NSEventMask mask=NSEventMaskMouseMoved|NSEventMaskLeftMouseDown|NSEventMaskRightMouseDown|NSEventMaskOtherMouseDown;
        globalMonitor=[NSEvent addGlobalMonitorForEventsMatchingMask:mask handler:^(NSEvent *e){track(e);}];
        localMonitor=[NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent *(NSEvent *e){
            track(e);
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

void tm_attach(void *raw, void *webview, bool quick) {
    NSWindow *window=(__bridge NSWindow *)raw;
    window.collectionBehavior=NSWindowCollectionBehaviorCanJoinAllSpaces |
        NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorStationary |
        NSWindowCollectionBehaviorIgnoresCycle;
    window.level=NSPopUpMenuWindowLevel;
    window.acceptsMouseMovedEvents=YES;
    window.backgroundColor=NSColor.clearColor;
    window.opaque=NO;
    if (quick) {
        // WKWebView 可能先于无边框窗口加载，明确指定键盘接收者。
        NSView *inputView=(__bridge NSView *)webview;
        [window setInitialFirstResponder:inputView];
        [window makeFirstResponder:inputView];
        NSScreen *screen=pointerScreen() ?: NSScreen.mainScreen;
        NSRect area=screen.visibleFrame;
        [window setFrameOrigin:NSMakePoint(round(NSMidX(area)-260),round(NSMidY(area)-95))];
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
