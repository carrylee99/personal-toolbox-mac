use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{Local, TimeZone};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::{io::Read, time::Duration};
use tauri_plugin_notification::NotificationExt;

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(err)
}

// 只放行毛泽东诗词目录和各站实际使用的数字详情路径，页面提供的链接不能扩展访问范围。
fn poem_url(url: &str) -> bool {
    let numbered = |prefix: &str, suffix: &str| {
        url.strip_prefix(prefix)
            .and_then(|s| s.strip_suffix(suffix))
            .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
    };
    matches!(
        url,
        "https://yunshuwu.cn/chaps/861.html"
            | "https://www.gushici.net/t/7/7632/index.html"
            | "https://www.shicile.com/author/maozedong/p-1"
            | "https://www.gushiju.net/shici/z-%E6%AF%9B%E6%B3%BD%E4%B8%9C"
    ) || url
        .strip_prefix("https://www.gushici.net/t/7/7632/index_")
        .and_then(|s| s.strip_suffix(".html"))
        .is_some_and(|page| matches!(page.as_bytes(), [b'2'..=b'9'] | b"10"))
        || numbered("https://yunshuwu.cn/chap/", ".html")
        || numbered("https://www.shicile.com/detail/", "")
        || numbered("https://www.gushiju.net/shici/", "")
}

pub fn fetch(url: &str) -> Reply {
    if !poem_url(url) {
        return Err("无效的诗词地址".into());
    }
    let mut bytes = Vec::new();
    let response = client()?
        .get(url)
        // 逐站尝试，单次读取不沿用飞书的 12 秒超时。
        .timeout(Duration::from_secs(4))
        .header("User-Agent", "Mozilla/5.0 PersonalToolbox/0.1")
        .header("Accept", "text/html;charset=utf-8")
        .send()
        .map_err(|e| {
            if e.is_timeout() {
                "诗词源连接超时".to_owned()
            } else {
                "诗词源暂不可用".to_owned()
            }
        })?;
    if !response.status().is_success() {
        return Err(format!("诗词源返回 {}", response.status()));
    }
    response
        .take(2_097_153)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > 2_097_152 {
        return Err("诗词内容过大".into());
    }
    Ok(Value::String(String::from_utf8(bytes).map_err(err)?))
}

fn timestamp(value: &Value) -> Option<chrono::DateTime<Local>> {
    Local.timestamp_millis_opt(value.as_i64()?).single()
}

fn send(config: &Value, notes: &[Value], kind: &str) -> Reply {
    let bot = &config["memo"]["feishu"];
    let now = Local::now();
    let mut lines = vec![];
    let title = match kind {
        "test" => "飞书机器人测试",
        "deadline" => "任务截止提醒",
        _ => "待办提醒",
    };
    if kind == "test" {
        lines.push("测试成功，机器人已连接。".to_owned());
    } else {
        if notes.is_empty() {
            return Ok(json!({"skipped":true,"noteCount":0,"reason":"empty"}));
        }
        let scope = if kind == "deadline" {
            "到期任务"
        } else if bot["pushScope"] == "today_created_pending" {
            "今日新增未完成"
        } else {
            "全部未完成"
        };
        lines.push(format!(
            "{} {} 条 · {}",
            scope,
            notes.len(),
            now.format("%Y-%m-%d %H:%M")
        ));
        for (i, n) in notes.iter().take(30).enumerate() {
            lines.push(format!("{}. {}", i + 1, string(&n["title"])));
            if kind == "deadline" {
                if let Some(due) = timestamp(&n["dueAt"]) {
                    lines.push(format!("截止时间 {}", due.format("%Y-%m-%d %H:%M")));
                }
            }
            let detail = string(&n["detail"]);
            if !detail.is_empty() {
                lines.push(detail.chars().take(120).collect());
            }
        }
        if notes.len() > 30 {
            lines.push(format!(
                "还有 {} 条，请打开记性真不好查看。",
                notes.len() - 30
            ));
        }
    }
    let rows: Vec<_> = lines
        .into_iter()
        .map(|text| json!([{"tag":"text","text":text}]))
        .collect();
    let mut payload = json!({"msg_type":"post","content":{"post":{"zh_cn":{"title":format!("记性真不好{title}"),"content":rows}}}});
    let secret = string(&bot["secret"]);
    if !secret.is_empty() {
        let stamp = now.timestamp().to_string();
        let signer =
            Hmac::<Sha256>::new_from_slice(format!("{stamp}\n{secret}").as_bytes()).map_err(err)?;
        payload["timestamp"] = json!(stamp);
        payload["sign"] = json!(STANDARD.encode(signer.finalize().into_bytes()));
    }
    // 保持原有机器人签名协议，不跟随重定向，不把含 Webhook 的错误写进日志。
    let url = string(&bot["webhookUrl"]);
    if !url.starts_with("https://") {
        return Err("请配置 HTTPS 飞书机器人地址".into());
    }
    let response = client()?
        .post(url)
        .json(&payload)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| "飞书请求失败，请检查网络")?;
    let reply: Value = response.json().map_err(|_| "机器人响应异常")?;
    if reply["code"] != 0 && reply["StatusCode"] != 0 {
        return Err("飞书机器人拒绝请求，请检查设置".into());
    }
    Ok(
        json!({"skipped":false,"noteCount":notes.len(),"pushScope":bot["pushScope"],"sentAt":now.to_rfc3339()}),
    )
}

fn pending(config: &Value, notes: &[Value]) -> Vec<Value> {
    let today = Local::now().date_naive();
    let all = config["memo"]["feishu"]["pushScope"] != "today_created_pending";
    notes
        .iter()
        .filter(|n| {
            n["completed"] != true
                && (all || timestamp(&n["createdAt"]).is_some_and(|v| v.date_naive() == today))
        })
        .cloned()
        .collect()
}

pub fn manual(app: &AppHandle, op: &str) -> Reply {
    let state = app.state::<Mutex<Store>>();
    let (config, notes) = {
        let store = state.lock().map_err(err)?;
        if !crate::enabled(&store.config, "memo") {
            return Err("每日备忘已关闭".into());
        }
        (store.config.clone(), memo::ordered(&store.notes()?))
    };
    if op == "memo:testFeishuBot" {
        return send(&config, &[], "test");
    }
    send(
        &config,
        &pending(&config, notes["notes"].as_array().ok_or("备忘格式错误")?),
        "manual",
    )
}

fn check(app: &AppHandle) -> Result<(), String> {
    let now = Local::now();
    let day = now.format("%Y-%m-%d").to_string();
    let minute = now.format("%H:%M").to_string();
    let state = app.state::<Mutex<Store>>();
    let config = {
        let store = state.lock().map_err(err)?;
        if !crate::enabled(&store.config, "memo") {
            return Ok(());
        }
        store.config.clone()
    };
    let still_enabled = || -> Result<bool, String> {
        Ok(crate::enabled(&state.lock().map_err(err)?.config, "memo"))
    };
    let reminder = &config["memo"]["deadlineNotify"];
    let bot = &config["memo"]["feishu"];
    let auto = bot["enabled"] == true
        && bot["pushTimes"]
            .as_array()
            .is_some_and(|list| list.contains(&json!(minute)))
        && !(bot["lastPushedDate"] == day
            && bot["lastPushedTimes"]
                .as_array()
                .is_some_and(|list| list.contains(&json!(minute))));
    if reminder["enabled"] != true && !auto {
        return Ok(());
    }
    let data = memo::ordered(&state.lock().map_err(err)?.notes()?);
    let notes = data["notes"].as_array().ok_or("备忘格式错误")?;
    if reminder["enabled"] == true {
        let due: Vec<_> = notes
            .iter()
            .filter(|n| {
                n["completed"] != true
                    && n["deadlineNotifiedAt"].is_null()
                    && n["dueAt"]
                        .as_i64()
                        .is_some_and(|t| t > 0 && t <= now.timestamp_millis() / 60000 * 60000)
            })
            .cloned()
            .collect();
        if !due.is_empty() {
            let mut sent = false;
            if reminder["channels"]["macos"] == true && still_enabled()? {
                let body = due
                    .iter()
                    .take(3)
                    .map(|n| string(&n["title"]))
                    .collect::<Vec<_>>()
                    .join("\n");
                sent = app
                    .notification()
                    .builder()
                    .title(format!("{} 项备忘已到期", due.len()))
                    .body(body)
                    .show()
                    .is_ok();
            }
            if reminder["channels"]["feishu"] == true && still_enabled()? {
                match send(&config, &due, "deadline") {
                    Ok(_) => sent = true,
                    Err(e) => eprintln!("截止提醒失败 {e}"),
                }
            }
            if sent {
                // 网络请求期间允许修改任务。只给原目录下仍未完成且截止时间未变的任务标记已通知。
                let store = state.lock().map_err(err)?;
                if store.config["vaultPath"] == config["vaultPath"] {
                    let mut current = store.notes()?;
                    let snapshot: std::collections::HashMap<_, _> = due
                        .iter()
                        .map(|v| (string(&v["id"]), &v["dueAt"]))
                        .collect();
                    for n in current["notes"].as_array_mut().ok_or("备忘格式错误")? {
                        if n["completed"] != true
                            && snapshot.get(string(&n["id"])) == Some(&&n["dueAt"])
                        {
                            n["deadlineNotifiedAt"] = json!(now.timestamp_millis());
                        }
                    }
                    store.save_notes(&current)?;
                }
            }
        }
    }
    if auto
        && still_enabled()?
        && send(&config, &pending(&config, notes), "auto")?["skipped"] == false
    {
        let mut store = state.lock().map_err(err)?;
        let mut next = store.config.clone();
        let current = &mut next["memo"]["feishu"];
        if current["webhookUrl"] == bot["webhookUrl"] {
            if current["lastPushedDate"] != day {
                current["lastPushedTimes"] = json!([]);
            }
            current["lastPushedDate"] = json!(day);
            current["lastPushedTimes"]
                .as_array_mut()
                .ok_or("推送时间格式错误")?
                .push(json!(minute));
            store.save_config(&next)?;
            store.config = next;
        }
    }
    Ok(())
}

pub fn start(app: AppHandle) {
    // 单一后台任务串行执行，主窗口隐藏后继续提醒，失败后下一分钟再检查到期项。
    std::thread::spawn(move || loop {
        if let Err(e) = check(&app) {
            eprintln!("提醒检查异常 {e}");
        }
        let wait = 60000 - Local::now().timestamp_millis().rem_euclid(60000);
        std::thread::sleep(Duration::from_millis(wait as u64));
    });
}
