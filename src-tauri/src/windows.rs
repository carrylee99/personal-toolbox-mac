use super::*;
use std::{ffi::c_void, sync::OnceLock};
use tauri::{WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

static PENDING_QUOTA: Mutex<Option<Value>> = Mutex::new(None);
pub fn open_quota(app: &AppHandle, id: Value) -> Result<(), String> {
    if app.get_webview_window("main").is_some() {
        main_window(app, false)?;
        app.emit_to("main", "quota:open", id).map_err(err)
    } else {
        *PENDING_QUOTA.lock().map_err(err)? = Some(id);
        main_window(app, false)
    }
}

static PENDING: Mutex<Option<Value>> = Mutex::new(None);

pub fn open_note(app: &AppHandle, id: Value) -> Result<(), String> {
    if app.get_webview_window("main").is_some() {
        main_window(app, false)?;
        app.emit_to("main", "memo:openNote", id).map_err(err)
    } else {
        *PENDING.lock().map_err(err)? = Some(id);
        main_window(app, false)
    }
}

pub fn ready(app: &AppHandle) -> Result<(), String> {
    if let Some(id) = PENDING_QUOTA.lock().map_err(err)?.take() {
        app.emit_to("main", "quota:open", id).map_err(err)?;
    }
    if let Some(id) = PENDING.lock().map_err(err)?.take() {
        app.emit_to("main", "memo:openNote", id).map_err(err)?;
    }
    Ok(())
}

static APP: OnceLock<AppHandle> = OnceLock::new();
static KEYS: Mutex<Vec<(Shortcut, &'static str)>> = Mutex::new(Vec::new());

extern "C" {
    fn tm_attach(window: *mut c_void, view: *mut c_void, kind: u8);
    fn tm_tools_pin(pinned: bool);
    fn tm_hide_tools();
    fn tm_tools_layout(mode: u8);
    fn tm_toggle();
    fn tm_quota();
    fn tm_quota_view(quota: bool);
    fn tm_close();
    fn tm_drag_quick();
    fn tm_configure(enabled: bool, delay: u32, memo: bool, quota: bool);
}

pub fn configure(app: &AppHandle, config: &Value) -> Result<(), String> {
    let notch = enabled(config, "notch");
    let memo = enabled(config, "memo");
    let quota = enabled(config, "quota");
    let ms = config["notch"]["hoverDelayMs"]
        .as_u64()
        .filter(|v| *v <= 10000 && *v % 100 == 0)
        .ok_or("悬停时间须为 0–10 秒，最多一位小数")?;
    app.run_on_main_thread(move || unsafe { tm_configure(notch, ms as u32, memo, quota) })
        .map_err(err)
}

pub fn init(app: &AppHandle, config: &Value) -> Result<(), String> {
    APP.set(app.clone()).map_err(|_| "重复初始化")?;
    configure(app, config)?;
    // 启动时逐个注册，系统已占用的组合不影响其他功能。
    let mut staged = config.clone();
    staged["modules"] = json!({"memo":false,"quota":false,"tools":false});
    staged["notch"]["enabled"] = json!(false);
    if let Err(e) = keys(app, &staged, None, || Ok(())) {
        eprintln!("主窗口快捷键未启用 {e}");
    }
    for module in ["memo", "notch", "quota", "tools"] {
        if enabled(config, module) {
            let mut next = staged.clone();
            update_modules(&mut next, &json!({(module):true}))?;
            if let Err(e) = keys(app, &next, Some(&staged), || Ok(())) {
                eprintln!("{module} 快捷键未启用 {e}");
            }
            staged = next;
        }
    }
    Ok(())
}

fn shortcut_plan(
    config: &Value,
    previous: Option<&Value>,
    old: &[(Shortcut, &'static str)],
) -> Result<Vec<(Shortcut, &'static str)>, String> {
    let value = &config["shortcuts"];
    let mut next = Vec::new();
    for (name, module) in [
        ("quickMemo", "memo"),
        ("openMain", "settings"),
        ("notch", "notch"),
        ("quota", "quota"),
        ("tools", "tools"),
    ] {
        if !enabled(config, module) || (name == "quota" && value[name].is_null()) {
            continue;
        }
        // 切换开关时不重试启动时已冲突的无关组合，避免它阻止用户停用其他功能。
        if previous
            .is_some_and(|prev| enabled(prev, module) && prev["shortcuts"][name] == value[name])
            && !old.iter().any(|(_, id)| *id == name)
        {
            continue;
        }
        let text = string(&value[name]);
        let key = text
            .parse::<Shortcut>()
            .map_err(|_| format!("快捷键格式无效 {text}"))?;
        if !text.contains('+') || next.iter().any(|(k, _)| *k == key) {
            return Err("快捷键需要修饰键，且不能重复".into());
        }
        next.push((key, name));
    }
    Ok(next)
}

// 先注册差集，全部成功并保存后再释放旧快捷键。互换两个组合键无需注销后抢占。
pub fn keys(
    app: &AppHandle,
    config: &Value,
    previous: Option<&Value>,
    save: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let old = KEYS.lock().map_err(err)?.clone();
    let next = shortcut_plan(config, previous, &old)?;
    let global = app.global_shortcut();
    let mut added = Vec::new();
    let result = (|| {
        for (key, _) in &next {
            if !old.iter().any(|(k, _)| k == key) {
                global
                    .register(*key)
                    .map_err(|_| format!("快捷键 {key} 被占用"))?;
                added.push(*key);
            }
        }
        save()
    })();
    if let Err(e) = result {
        for key in added {
            let _ = global.unregister(key);
        }
        return Err(e);
    }
    for (key, _) in old {
        if !next.iter().any(|(k, _)| *k == key) {
            let _ = global.unregister(key);
        }
    }
    *KEYS.lock().map_err(err)? = next;
    Ok(())
}

// 系统全局事件和前台 WebView 键盘事件可能同时到达。仅合并不同来源的同次按键，
// 保留用户有意的快速连续按键，并且只执行操作系统已成功注册的组合。
pub fn trigger(app: &AppHandle, key: Shortcut, local: bool) -> Result<(), String> {
    use std::time::Instant;
    static LAST: Mutex<Option<(Shortcut, bool, Instant)>> = Mutex::new(None);
    let action = KEYS
        .lock()
        .map_err(err)?
        .iter()
        .find(|(k, _)| *k == key)
        .map(|(_, name)| *name);
    if action.is_none() {
        return Err("快捷键未注册".into());
    }
    {
        let mut last = LAST.lock().map_err(err)?;
        if last.as_ref().is_some_and(|(k, source, at)| {
            *k == key && *source != local && at.elapsed().as_millis() < 120
        }) {
            *last = None;
            return Ok(());
        }
        *last = Some((key, local, Instant::now()));
    }
    match action {
        Some("tools") => toggle_tools(app),
        Some("quickMemo") => quick(app, json!({"dueAt":null,"groupId":""})),
        Some("openMain") => main_window(app, true),
        Some("notch") => toggle(app),
        Some("quota") => {
            let notch = {
                let state = app.state::<Mutex<Store>>();
                let store = state.lock().map_err(err)?;
                if !enabled(&store.config, "quota") {
                    return Ok(());
                }
                enabled(&store.config, "notch")
            };
            if notch {
                app.run_on_main_thread(|| unsafe { tm_quota() })
                    .map_err(err)
            } else {
                open_quota(app, Value::Null)
            }
        }
        _ => Ok(()),
    }
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, key, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let handle = app.clone();
            let key = *key;
            tauri::async_runtime::spawn_blocking(move || {
                if let Err(e) = trigger(&handle, key, false) {
                    eprintln!("快捷键操作失败 {e}");
                }
            });
        })
        .build()
}

pub fn main_window(app: &AppHandle, toggle: bool) -> Result<(), String> {
    let main = match app.get_webview_window("main") {
        Some(w) => w,
        None => WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])
            .map_err(err)?
            .build()
            .map_err(err)?,
    };
    if toggle && main.is_focused().unwrap_or(false) && main.is_visible().unwrap_or(false) {
        return main.hide().map_err(err);
    }
    main.unminimize().map_err(err)?;
    main.show().map_err(err)?;
    main.set_focus().map_err(err)
}

pub fn close(app: &AppHandle) -> Result<(), String> {
    app.run_on_main_thread(|| unsafe { tm_close() })
        .map_err(err)
}
pub fn toggle(app: &AppHandle) -> Result<(), String> {
    app.run_on_main_thread(|| unsafe { tm_toggle() })
        .map_err(err)
}

#[no_mangle]
extern "C" fn tm_state(
    expanded: bool,
    keyboard: bool,
    quota: bool,
    memo_enabled: bool,
    quota_enabled: bool,
) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to(
            "notch",
            "notch:state",
            json!({"expanded":expanded,"keyboardOpened":keyboard,"quota":quota,"memoEnabled":memo_enabled,"quotaEnabled":quota_enabled,"inset":0}),
        );
    }
}

// 首次进入感应区才初始化 WebView。等待页面完成事件订阅后再显示，避免空白闪烁。
#[no_mangle]
extern "C" fn tm_request_panel() {
    if let Some(app) = APP.get() {
        if app.get_webview_window("notch").is_some() {
            return;
        }
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(e) = floating(&handle, "notch") {
                eprintln!("刘海初始化失败 {e}");
                let _ = close(&handle);
            }
        });
    }
}

#[no_mangle]
extern "C" fn tm_release_panel() {
    if let Some(w) = APP.get().and_then(|app| app.get_webview_window("notch")) {
        let _ = w.destroy();
    }
}

fn toggle_tools(app: &AppHandle) -> Result<(), String> {
    static OPEN: Mutex<()> = Mutex::new(());
    let _creating = OPEN.lock().map_err(err)?;
    if !enabled(
        &app.state::<Mutex<Store>>().lock().map_err(err)?.config,
        "tools",
    ) {
        return Err("开发工具已关闭".into());
    }
    if let Some(window) = app.get_webview_window("tools") {
        // 只有原生面板能判断当前是否可见，Tauri 的宿主窗口始终隐藏。
        return attach(&window, true);
    }
    floating(app, "tools")
}

#[no_mangle]
extern "C" fn tm_tools_home() {
    if let Some(window) = APP.get().and_then(|app| app.get_webview_window("tools")) {
        let _ = window.emit("tools:home", ());
    }
}

pub fn tools_layout(app: &AppHandle, layout: &str) -> Result<(), String> {
    let mode = match layout {
        "menu" => 0,
        "compact" => 1,
        "large" => 2,
        _ => return Err("无效的工具箱尺寸".into()),
    };
    app.run_on_main_thread(move || unsafe { tm_tools_layout(mode) })
        .map_err(err)
}

pub fn hide_tools(app: &AppHandle) -> Result<(), String> {
    app.run_on_main_thread(|| unsafe { tm_hide_tools() })
        .map_err(err)
}

pub fn pin_tools(app: &AppHandle, pinned: bool) -> Result<(), String> {
    app.run_on_main_thread(move || unsafe { tm_tools_pin(pinned) })
        .map_err(err)
}

#[no_mangle]
extern "C" fn tm_release_tools(reopen: bool) {
    if let Some(window) = APP.get().and_then(|app| app.get_webview_window("tools")) {
        if reopen {
            // 从睡眠恢复后需要重新创建同名宿主，等待旧窗口真正释放。
            let app = window.app_handle().clone();
            window.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    let app = app.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        if let Err(e) = toggle_tools(&app) {
                            eprintln!("工具箱重新打开失败 {e}");
                        }
                    });
                }
            });
        }
        let _ = window.destroy();
    }
}

fn floating(app: &AppHandle, label: &str) -> Result<(), String> {
    let (title, page, width, height) = match label {
        "quick" => ("极速备忘", "quick-memo.html", 520., 190.),
        "tools" => ("极速工具箱", "tools.html", 528., 80.),
        _ => ("刘海待办", "notch.html", 480., 284.),
    };
    let quick = label != "notch";
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title(title)
        .visible(false)
        .focused(false)
        .accept_first_mouse(true)
        .decorations(false)
        .resizable(false)
        .transparent(true)
        .shadow(quick)
        .always_on_top(true)
        .inner_size(width, height)
        .build()
        .map_err(err)?;
    if quick {
        attach(&window, true)?;
    }
    Ok(())
}

pub fn attach(win: &tauri::WebviewWindow, quick: bool) -> Result<(), String> {
    // with_webview 保证指针仅在主线程、窗口存活时使用。
    let kind = if win.label() == "tools" {
        2
    } else {
        u8::from(quick)
    };
    win.with_webview(move |webview| unsafe {
        tm_attach(webview.ns_window(), webview.inner(), kind);
    })
    .map_err(err)
}

pub fn drag_quick(app: &AppHandle) -> Result<(), String> {
    app.run_on_main_thread(|| unsafe { tm_drag_quick() })
        .map_err(err)
}

// 只响应原生面板失焦，隐藏的 Tauri 宿主不参与焦点判断。
#[no_mangle]
extern "C" fn tm_quick_blur() {
    if let Some(app) = APP.get() {
        let state = app.state::<Mutex<Store>>();
        if state.try_lock().is_ok_and(|store| !store.saving) {
            if let Some(window) = app.get_webview_window("quick") {
                let _ = window.destroy();
            }
        }
    }
}

pub fn quick(app: &AppHandle, context: Value) -> Result<(), String> {
    static OPEN: Mutex<()> = Mutex::new(());
    let _creating = OPEN.lock().map_err(err)?;
    if let Some(w) = app.get_webview_window("quick") {
        attach(&w, true)?;
        return w.emit("quickMemo:focus", ()).map_err(err);
    }
    {
        let state = app.state::<Mutex<Store>>();
        let mut store = state.lock().map_err(err)?;
        if !enabled(&store.config, "memo") {
            return Err("每日备忘已关闭".into());
        }
        store.quick = context;
        store.saving = false;
    }
    floating(app, "quick")
}

pub fn quota_available() -> bool {
    KEYS.lock()
        .is_ok_and(|keys| keys.iter().any(|(_, name)| *name == "quota"))
}
pub fn quota_view(app: &AppHandle, mode: bool) -> Result<(), String> {
    app.run_on_main_thread(move || unsafe { tm_quota_view(mode) })
        .map_err(err)
}
