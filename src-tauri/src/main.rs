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
        "config:setNotchEnabled" => next["notch"]["enabled"] = json!(a == true),
        "config:setNotchHoverDelay" => {
            if !a.as_u64().is_some_and(|n| n <= 10000 && n % 100 == 0) {
                return Err("悬停时间无效".into());
            }
            next["notch"]["hoverDelayMs"] = a.clone();
        }
        "config:setMemoSettings" if a.is_object() && a["feishu"].is_object() => {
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
    if op == "config:setShortcuts" {
        windows::keys(app, a, || store.save_config(&next))?;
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
    if notch_changed {
        windows::configure(app, &next["notch"])?;
    }
    let _ = app.emit_to("main", "config:changed", &next);
    let _ = app.emit_to("quick", "config:changed", public_config(&next));
    Ok(next)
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
            !op.starts_with("quickMemo:") && (!op.starts_with("notch:") || op == "notch:toggle")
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
            if store.config["shortcuts"]["quota"].is_null() {
                store.config["shortcuts"]["quota"] = json!("Alt+A");
            }
            store.watch(handle)?;
            let config = store.config.clone();
            quota::start(&handle, &store.home);
            app.manage(Mutex::new(store));
            windows::init(handle, &config)?;
            handle
                .get_webview_window("main")
                .ok_or("无法创建主窗口")?
                .show()?;
            services::start(handle.clone());
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "notch" => {
                api.prevent_close();
                let _ = windows::close(window.app_handle());
            }
            tauri::WindowEvent::Focused(false) if window.label() == "quick" => {
                let state = window.state::<Mutex<Store>>();
                if state.try_lock().is_ok_and(|store| !store.saving) {
                    let _ = window.destroy();
                }
            }
            _ => {}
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
