mod memo;
mod quota;
mod services;
mod storage;
mod windows;

use serde_json::{json, Value};
use std::{fs, path::PathBuf, sync::Mutex};
use storage::Store;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;

type Reply = Result<Value, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn string(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

const MODULES: [&str; 10] = [
    "dashboard",
    "memo",
    "quota",
    "tools",
    "toolJson",
    "toolTime",
    "toolJwt",
    "toolCalc",
    "textDiff",
    "smoke",
];

// 旧版没有 modules 字段。刘海始终使用原来的配置，避免两个入口互相覆盖。
fn enabled(config: &Value, name: &str) -> bool {
    match name {
        "notch" => config["notch"]["enabled"] != false,
        "settings" => true,
        _ => config["modules"][name] != false,
    }
}
fn update_modules(config: &mut Value, patch: &Value) -> Result<(), String> {
    let changes = patch.as_object().ok_or("功能设置格式错误")?;
    if !config["modules"].is_null() && !config["modules"].is_object() {
        return Err("功能设置格式错误，已保留原配置".into());
    }
    for (name, on) in changes {
        if !on.is_boolean() || !(MODULES.contains(&name.as_str()) || name == "notch") {
            return Err("功能设置无效".into());
        }
        if name == "notch" {
            config["notch"]["enabled"] = on.clone();
        } else {
            config["modules"][name] = on.clone();
        }
    }
    Ok(())
}

fn settings(app: &AppHandle, store: &mut Store, op: &str, args: &Value) -> Reply {
    let mut next = store.config.clone();
    let a = &args[0];
    match op {
        "config:setTheme" if matches!(string(a), "classic" | "natural" | "dark") => {
            next["theme"] = a.clone()
        }
        "config:setMemoFontSize"
            if matches!(string(a), "compact" | "standard" | "comfort" | "large") =>
        {
            next["memoFontSize"] = a.clone()
        }
        "config:setModules" => update_modules(&mut next, a)?,
        "config:setNotchEnabled" => next["notch"]["enabled"] = json!(a == true),
        "config:setNotchHoverDelay" => {
            if !a.as_u64().is_some_and(|n| n <= 10000 && n % 100 == 0) {
                return Err("悬停时间无效".into());
            }
            next["notch"]["hoverDelayMs"] = a.clone();
        }
        "config:setMemoSettings" if a.is_object() && a["feishu"].is_object() => {
            memo::delay_window(&a["autoDelay"])?;
            next["memo"] = a.clone();
            for key in ["lastPushedDate", "lastPushedTimes"] {
                next["memo"]["feishu"][key] = store.config["memo"]["feishu"][key].clone();
            }
        }
        "config:setOpenAtLogin" => {
            next["openAtLogin"] = json!(a == true);
            let login = app.autolaunch();
            if a == true {
                login.enable()
            } else {
                login.disable()
            }
            .map_err(err)?;
        }
        "config:setShortcuts" => next["shortcuts"] = a.clone(),
        "config:selectVaultPath" | "config:setVaultPath" => {
            let path = if op == "config:selectVaultPath" {
                let Some(p) = rfd::FileDialog::new()
                    .set_directory(store.vault())
                    .pick_folder()
                else {
                    return Ok(next);
                };
                p
            } else {
                PathBuf::from(string(a))
            };
            let path = path.canonicalize().map_err(err)?;
            if !path.is_dir() {
                return Err("请选择有效目录".into());
            }
            if path != store.vault()
                && path != store.home.join("Vault")
                && (path.join(".personal-toolbox").exists()
                    || path.join("Smoke Tests").exists()
                    || path
                        .join(".obsidian/plugins/smoke-test-recorder/data.json")
                        .exists())
                && !path.join(".personal-toolbox/true-memory-v2").is_file()
            {
                return Err(
                    "独立验证版不接管已有数据目录。请选择空目录，使用 JSON 导入备忘副本".into(),
                );
            }
            if path != store.vault() && op == "config:setVaultPath" {
                let confirmed = rfd::FileDialog::new()
                    .set_directory(&path)
                    .set_title("确认使用此数据目录")
                    .pick_folder();
                if confirmed.as_deref() != Some(&path) {
                    return Ok(next);
                }
            }
            next["vaultPath"] = json!(path);
        }
        _ => return Err("不支持的配置项".into()),
    }
    let switched = |name: &str| enabled(&next, name) != enabled(&store.config, name);
    let memo_changed = switched("memo");
    let quota_changed = switched("quota");
    let shortcuts_changed = memo_changed || quota_changed || switched("notch") || switched("tools");
    if memo_changed && !enabled(&next, "memo") && app.get_webview_window("quick").is_some() {
        return Err("请先完成极速备忘编辑".into());
    }
    if op == "config:setShortcuts" || shortcuts_changed {
        windows::keys(app, &next, Some(&store.config), || store.save_config(&next))?;
    } else if let Err(e) = store.save_config(&next) {
        if op == "config:setOpenAtLogin" {
            let login = app.autolaunch();
            let _ = if store.config["openAtLogin"] == true {
                login.enable()
            } else {
                login.disable()
            };
        }
        return Err(e);
    }
    let changed = next["vaultPath"] != store.config["vaultPath"];
    let notch_changed = next["notch"] != store.config["notch"];
    let previous = std::mem::replace(&mut store.config, next.clone());
    if changed {
        if let Err(e) = store.watch(app) {
            store.config = previous;
            store.save_config(&store.config)?;
            return Err(e);
        }
        let _ = app.emit("memo:changed", ());
    }
    if quota_changed {
        quota::set_enabled(app, enabled(&next, "quota"))?;
    }
    if notch_changed || memo_changed || quota_changed {
        windows::configure(app, &next)?;
    }
    if next["memo"]["autoDelay"] != previous["memo"]["autoDelay"] {
        let _ = app.emit_to("notch", "memo:changed", ());
    }
    let _ = app.emit_to("main", "config:changed", &next);
    let _ = app.emit_to("quick", "config:changed", public_config(&next));
    if !enabled(&next, "tools") {
        if let Some(w) = app.get_webview_window("tools") {
            let _ = w.destroy();
        }
    } else if previous["modules"] != next["modules"] || previous["theme"] != next["theme"] {
        let _ = app.emit_to("tools", "tools:changed", tools_config(&next));
    }
    Ok(next)
}

// 浮窗只需要主题和工具开关，不下发备忘、推送或其他账户配置。
fn tools_config(config: &Value) -> Value {
    json!({"modules":config["modules"],"theme":config["theme"]})
}

fn public_config(config: &Value) -> Value {
    let mut safe = config.clone();
    safe["memo"]["feishu"] = Value::Null;
    safe
}

fn handle(window: tauri::WebviewWindow, op: &str, args: Value) -> Reply {
    let app = window.app_handle();
    let label = window.label();
    let quick = label == "quick";
    let main = label == "main";
    // 通过发起请求的真实 WebView 授权，刘海和极速备忘不能更改设置或发起推送。
    let allowed = match label {
        "main" => {
            !op.starts_with("tools:")
                && !op.starts_with("quickMemo:")
                && (!op.starts_with("notch:") || op == "notch:toggle")
        }
        "notch" => matches!(
            op,
            "notch:ready"
                | "notch:quotaView"
                | "quota:list"
                | "quota:open"
                | "quota:refresh"
                | "notch:collapse"
                | "notch:openNote"
                | "notch:quickMemo"
                | "memo:listData"
                | "memo:toggleNote"
                | "memo:listNotes"
        ),
        "tools" => matches!(
            op,
            "tools:config" | "tools:close" | "tools:drag" | "tools:pin" | "tools:layout"
        ),
        "quick" => {
            op.starts_with("quickMemo:")
                || op.starts_with("file:")
                || matches!(
                    op,
                    "config:get"
                        | "memo:listData"
                        | "memo:listNotes"
                        | "memo:saveGroup"
                        | "memo:createNote"
                )
        }
        _ => false,
    };
    if !allowed {
        return Err("此窗口没有操作权限".into());
    }
    if op.starts_with("quota:") {
        return quota::dispatch(app, op, &args[0], main);
    }
    let state = app.state::<Mutex<Store>>();
    // 延迟到达的窗口事件也必须遵守开关。主窗口 ready 仍需投递额度导航。
    if matches!(
        op,
        "notch:toggle" | "notch:openNote" | "notch:quickMemo" | "notch:quotaView" | "poem:fetch"
    ) {
        let store = state.lock().map_err(err)?;
        let module = match op {
            "notch:openNote" | "notch:quickMemo" => "memo",
            "notch:quotaView" if args[0] == true => "quota",
            "poem:fetch" => "dashboard",
            _ => "notch",
        };
        if !enabled(&store.config, module)
            || (op.starts_with("notch:") && !enabled(&store.config, "notch"))
        {
            return Err("该功能已关闭".into());
        }
    }
    match op {
        "shortcut:trigger" if main => {
            windows::trigger(app, string(&args[0]).parse().map_err(err)?, true)?
        }
        "memo:ready" => windows::ready(app)?,
        "notch:toggle" => windows::toggle(app)?,
        "notch:quotaView" => windows::quota_view(app, args[0] == true)?,
        "notch:ready" => windows::attach(&window, false)?,
        "notch:collapse" => windows::close(app)?,
        "notch:openNote" => {
            windows::close(app)?;
            windows::open_note(app, args[0].clone())?;
        }
        "notch:quickMemo" => {
            windows::close(app)?;
            windows::quick(app, json!({"dueAt":args[0],"groupId":args[1]}))?;
        }
        "tools:config" => return Ok(tools_config(&state.lock().map_err(err)?.config)),
        "tools:layout" => windows::tools_layout(app, string(&args[0]))?,
        "tools:pin" => windows::pin_tools(app, args[0] == true)?,
        "tools:drag" | "quickMemo:drag" => windows::drag_quick(app)?,
        "tools:close" => windows::hide_tools(app)?,
        "quickMemo:close" => window.destroy().map_err(err)?,
        "quickMemo:getContext" => return Ok(state.lock().map_err(err)?.quick.clone()),
        "quickMemo:setSaving" => state.lock().map_err(err)?.saving = args[0] == true,
        "poem:fetch" => return services::fetch(string(&args[0])),
        "memo:testFeishuBot" | "memo:pushToFeishu" => return services::manual(app, op),
        "config:get" => {
            let store = state.lock().map_err(err)?;
            return Ok(if main {
                store.config.clone()
            } else {
                public_config(&store.config)
            });
        }
        _ => {
            let mut store = state.lock().map_err(err)?;
            return match op.split_once(':').map(|v| v.0) {
                Some("config") => settings(app, &mut store, op, &args),
                Some("file") => store.file(op, &args, quick),
                Some("dialog") => store.dialog(op, &args),
                Some("memo") => {
                    if !enabled(&store.config, "memo") {
                        return Err("每日备忘已关闭".into());
                    }
                    let result = store.memo(op, &args)?;
                    if !matches!(op, "memo:listData" | "memo:listNotes" | "memo:snapshot") {
                        let _ = app.emit("memo:changed", ());
                    }
                    Ok(result)
                }
                _ => Err("未知操作".into()),
            };
        }
    }
    Ok(Value::Null)
}

// 文件和网络操作不占用 AppKit 主线程。所有写入口共用 Store 互斥边界。
#[tauri::command]
async fn dispatch(window: tauri::WebviewWindow, op: String, args: Value) -> Reply {
    tauri::async_runtime::spawn_blocking(move || handle(window, &op, args))
        .await
        .map_err(err)?
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(windows::plugin())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![dispatch])
        .setup(|app| {
            let home = app.path().app_data_dir()?;
            fs::create_dir_all(&home)?;
            let lock = fs::File::create(home.join("instance.lock"))?;
            lock.try_lock().map_err(|_| "记性真不好已在运行")?;
            app.manage(lock);
            let handle = app.handle();
            let mut store = Store::open(home)?;
            if store.config["shortcuts"]["tools"].is_null() {
                store.config["shortcuts"]["tools"] = json!("Alt+D");
            }
            if store.config["shortcuts"]["quota"].is_null() {
                store.config["shortcuts"]["quota"] = json!("Alt+A");
            }
            store.watch(handle)?;
            let config = store.config.clone();
            quota::start(handle, &store.home, enabled(&config, "quota"));
            app.manage(Mutex::new(store));
            windows::init(handle, &config)?;
            handle
                .get_webview_window("main")
                .ok_or("无法创建主窗口")?
                .show()?;
            services::start(handle.clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "notch" {
                    api.prevent_close();
                    let _ = windows::close(window.app_handle());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("记性真不好启动失败");
    app.run(|handle, event| {
        // 关闭最后一个窗口后仍处理快捷键和提醒。显式退出带退出码，不拦截。
        if let tauri::RunEvent::ExitRequested {
            code: None,
            ref api,
            ..
        } = event
        {
            api.prevent_exit();
        }
        if let tauri::RunEvent::Reopen { .. } = event {
            let _ = windows::main_window(handle, false);
        }
    });
}
