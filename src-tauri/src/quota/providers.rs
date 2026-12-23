use super::*;
use reqwest::blocking::{Client, RequestBuilder};
use std::{
    io::{BufRead, BufReader, Read, Write},
    os::unix::fs::PermissionsExt,
    process::{Command, Stdio},
    sync::mpsc,
};

// 仅执行固定的官方 CLI 子命令，不接受来自 WebView 的可执行文件或命令行。
fn cli(name: &str, a: &Account) -> Result<Command, String> {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or("找不到用户目录")?;
    let mut paths = vec![
        home.join(".local/bin"),
        home.join(".npm-global/bin"),
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
        home.join("google-cloud-sdk/bin"),
        home.join(".antigravity/bin"),
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS".into(),
    ];
    paths.extend(
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .filter(|p| p.is_absolute()),
    );
    let exe = paths
        .iter()
        .map(|p| p.join(name))
        .find(|p| {
            p.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
        .ok_or_else(|| format!("未找到 {name}，请安装官方 CLI 并登录"))?;
    let mut cmd = Command::new(exe);
    cmd.env("PATH", std::env::join_paths(paths).map_err(err)?)
        .current_dir(&home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if name != "gcloud" && !a.source.is_empty() {
        if !PathBuf::from(&a.source).is_dir() {
            return Err("指定的登录目录不存在".into());
        }
        cmd.env(
            if name == "codex" {
                "CODEX_HOME"
            } else {
                "HOME"
            },
            &a.source,
        );
    }
    Ok(cmd)
}

// 超时或读取失败时也要回收子进程。原始 CLI 输出及令牌不返回界面、不写日志。
fn invoke(mut cmd: Command, rpc: bool, hint: &'static str) -> Result<String, String> {
    let mut child = cmd.spawn().map_err(|_| hint)?;
    let (tx, rx) = mpsc::sync_channel(1);
    let mut input = child.stdin.take().ok_or(hint)?;
    let out = child.stdout.take().ok_or(hint)?;
    std::thread::spawn(move || {
        let run = || -> Result<String, String> {
            let mut reader = BufReader::new(out.take(4 * 1024 * 1024));
            if rpc {
                writeln!(input,"{}",json!({"method":"initialize","id":1,"params":{"clientInfo":{"name":"true_memory","title":"记性真不好","version":"2.0.0"}}})).map_err(|_|hint)?;
                for line in reader.lines() {
                    let line = line.map_err(|_| hint)?;
                    let Ok(v) = serde_json::from_str::<Value>(&line) else {
                        continue;
                    };
                    if v["id"] == 1 {
                        if v.get("error").is_some() {
                            return Err(hint.into());
                        }
                        writeln!(input, "{}", json!({"method":"initialized"})).map_err(|_| hint)?;
                        writeln!(
                            input,
                            "{}",
                            json!({"method":"account/rateLimits/read","id":2})
                        )
                        .map_err(|_| hint)?;
                    } else if v["id"] == 2 {
                        if v.get("error").is_some() {
                            return Err(hint.into());
                        }
                        return Ok(v["result"].to_string());
                    }
                }
                Err(hint.into())
            } else {
                drop(input);
                let mut result = String::new();
                reader.read_to_string(&mut result).map_err(|_| hint)?;
                Ok(result)
            }
        };
        let _ = tx.send(run());
    });
    let result = rx.recv_timeout(Duration::from_secs(22));
    let _ = child.kill();
    let _ = child.wait();
    result.map_err(|_| "查询超时，请检查登录状态和网络")?
}
fn number(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.parse::<f64>().ok())
        .filter(|f| f.is_finite())
}
fn nonempty<'a>(obj: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter()
        .find_map(|k| obj[*k].as_str().filter(|s| !s.is_empty()))
}
fn duration(min: i64) -> String {
    match min {
        10080 => "每周额度".into(),
        1440 => "每日额度".into(),
        n if n > 0 && n % 60 == 0 => format!("{} 小时额度", n / 60),
        n if n > 0 => format!("{n} 分钟额度"),
        _ => "额度".into(),
    }
}
fn codex(data: &Value) -> Result<Reading, String> {
    let mut r = Reading::default();
    let mut sets = Vec::new();
    if let Some(map) = data["rateLimitsByLimitId"].as_object() {
        sets.extend(map.iter().map(|(key, v)| (key.as_str(), v)));
    }
    let default = &data["rateLimits"];
    let key = nonempty(default, &["limitId"]).unwrap_or("codex");
    if !default.is_null() && !sets.iter().any(|(k, v)| *k == key || *v == default) {
        sets.push((key, default))
    }
    sets.sort_by_key(|(k, _)| *k != "codex");
    for (k, v) in sets {
        let id = nonempty(v, &["limitId"]).unwrap_or(k);
        let prefix = if id == "codex" {
            String::new()
        } else {
            format!("{} · ", nonempty(v, &["limitName"]).unwrap_or(id))
        };
        for slot in ["primary", "secondary"] {
            let w = &v[slot];
            let Some(used) = number(&w["usedPercent"]).filter(|n| *n >= 0.) else {
                continue;
            };
            let reset = w["resetsAt"].as_i64().and_then(|s| s.checked_mul(1000));
            let mins = w["windowDurationMins"].as_i64().unwrap_or(0);
            r.add(
                format!("{id}:{slot}:{mins}"),
                format!("{prefix}{}", duration(mins)),
                (100. - used).max(0.),
                "%",
                reset,
            );
        }
    }
    r.finish("当前登录未提供 Codex 额度，请检查 ChatGPT 账户")
}
fn agy(data: &Value) -> Result<Reading, String> {
    let mut r = Reading::default();
    let groups = [
        &data["command"]["data"],
        &data["summary"],
        &data["response"],
        data,
    ]
    .iter()
    .find_map(|v| v["groups"].as_array())
    .ok_or("请升级 agy 至 1.5.22 或更新版本，并使用订阅账户登录")?;
    for group in groups {
        let name = nonempty(group, &["displayName", "display_name", "name"]).unwrap_or("模型组");
        let name = match name.to_ascii_lowercase().as_str() {
            "gemini models" => "Gemini",
            "claude and gpt models" | "claude & gpt models" => "Claude / GPT",
            _ => name,
        };
        for b in group["buckets"].as_array().into_iter().flatten() {
            let Some(id) = nonempty(b, &["bucketId", "bucket_id", "id"]) else {
                continue;
            };
            let window = string(&b["window"]);
            let title =
                nonempty(b, &["displayName", "display_name", "name", "window"]).unwrap_or(id);
            let period = match (window, title) {
                ("5h", _) | (_, "Five Hour Limit Remaining") => "5h",
                ("weekly", _) | (_, "Weekly Limit Remaining") => "weekly",
                _ => title,
            };
            let key = format!("{id}:{window}");
            let slot = ModelSlot {
                group: name.to_owned(),
                period: period.to_owned(),
                id: key.clone(),
                disabled: b["disabled"] == true,
            };
            if slot.disabled {
                // 禁用的 5 小时额度也可能返回 100%，不能作为可用额度记录。
                r.slots.push(slot);
                continue;
            }
            let remain = &b["remaining"];
            // agy 1.6.3 使用下划线字段，旧版还可能将读数封装在 remaining 中。
            let field = |keys: &[&str]| {
                keys.iter().find_map(|&key| {
                    number(&b[key])
                        .or_else(|| number(&remain[key]))
                        .or_else(|| {
                            (remain["case"] == key)
                                .then(|| number(&remain["value"]))
                                .flatten()
                        })
                })
            };
            let (value, unit) = if let Some(f) = field(&["remainingFraction", "remaining_fraction"])
                .filter(|f| (0.0..=1.0).contains(f))
            {
                (f * 100.0, "%")
            } else if let Some(n) = field(&["remainingCount", "remaining_count"]) {
                (n, "次剩余")
            } else {
                continue;
            };
            let reset = nonempty(b, &["resetTime", "reset_time"])
                .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
                .map(|t| t.timestamp_millis());
            let title = match period {
                "5h" => "5 小时额度",
                "weekly" => "周额度",
                _ => title,
            };
            // 同一额度可由多个模型组共享，保持旧指标 ID 以便接续历史。
            r.slots.push(slot);
            r.add(key, format!("{name} · {title}"), value, unit, reset);
        }
    }
    r.finish("当前模型组没有可用读数，请检查 agy usage --json")
}
fn get(req: RequestBuilder) -> Result<Value, String> {
    let res = req.send().map_err(|_| "网络连接失败或查询超时")?;
    match res.status().as_u16() {
        200..=299 => serde_json::from_reader(res.take(8 * 1024 * 1024))
            .map_err(|_| "接口响应格式不正确".into()),
        401 | 403 => Err("授权失效或缺少项目只读权限".into()),
        429 => Err("请求频繁，请稍后刷新".into()),
        code => Err(format!("官方接口返回 HTTP {code}")),
    }
}
fn deepseek(data: &Value) -> Result<Reading, String> {
    let mut r = Reading {
        exhausted: data["is_available"] == false,
        ..Default::default()
    };
    for info in data["balance_infos"].as_array().into_iter().flatten() {
        let code = string(&info["currency"]);
        if code.is_empty() {
            continue;
        }
        for (key, title) in [
            ("total_balance", "可用余额"),
            ("topped_up_balance", "充值余额"),
            ("granted_balance", "赠送余额"),
        ] {
            if let Some(v) = number(&info[key]) {
                r.add(format!("{code}:{key}"), title.to_string(), v, code, None)
            }
        }
    }
    r.finish("未返回余额明细")
}
// 目录选择器可能返回默认目录本身或它的符号链接。
pub(super) fn same_login(provider: &str, left: &str, right: &str) -> bool {
    if left == right {
        return true;
    }
    let resolve = |s: &str| -> Option<PathBuf> {
        let dir = if !s.is_empty() {
            PathBuf::from(s)
        } else {
            let home = PathBuf::from(std::env::var_os("HOME")?);
            if provider == "codex" {
                std::env::var_os("CODEX_HOME")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| home.join(".codex"))
            } else {
                home
            }
        };
        dir.canonicalize().ok()
    };
    matches!((resolve(left),resolve(right)),(Some(a),Some(b)) if a==b)
}

// 打开平台列表只检查程序是否可用，不触发登录或访问任何账户。
pub(super) fn tools() -> Value {
    let installed = |name| cli(name, &Account::default()).is_ok();
    json!({"codex":installed("codex"),"agy":installed("agy"),"gemini":installed("gcloud")})
}

pub(super) fn guide(provider: &str) -> Reply {
    let url = match provider {
        "agy" => "https://antigravity.google/docs/cli/getting-started/",
        "codex" => "https://developers.openai.com/codex/cli/",
        "gemini" => "https://docs.cloud.google.com/sdk/docs/install",
        "deepseek" => "https://platform.deepseek.com/api_keys",
        _ => return Err("没有可用指引".into()),
    };
    let status = Command::new("/usr/bin/open")
        .arg(url)
        .status()
        .map_err(err)?;
    if !status.success() {
        return Err("无法打开官方页面".into());
    }
    Ok(Value::Null)
}

pub(super) fn projects() -> Reply {
    let mut command = cli("gcloud", &Account::default())?;
    command.args([
        "projects",
        "list",
        "--quiet",
        "--limit=200",
        "--format=json(projectId,name)",
    ]);
    let hint = "请用 gcloud auth login 登录并确认项目访问权限";
    let raw = invoke(command, false, hint)?;
    let rows: Vec<Value> = serde_json::from_str(&raw).map_err(|_| hint)?;
    Ok(Value::Array(
        rows.iter()
            .filter_map(|row| {
                let id = nonempty(row, &["projectId"])?;
                Some(json!({"id": id,"name": string(&row["name"])}))
            })
            .collect(),
    ))
}

pub(super) fn read(a: &Account) -> Result<Reading, String> {
    query(a, None)
}

pub(super) fn query(a: &Account, new_key: Option<&str>) -> Result<Reading, String> {
    match a.provider.as_str() {
        "codex" => {
            let mut cmd = cli("codex", a)?;
            cmd.arg("app-server");
            let raw = invoke(cmd, true, "请在 Codex CLI 中登录 ChatGPT 并检查网络")?;
            codex(&serde_json::from_str(&raw).map_err(|_| "Codex 返回格式异常")?)
        }
        "agy" => {
            let mut cmd = cli("agy", a)?;
            cmd.args(["usage", "--json"]);
            let raw = invoke(cmd, false, "请检查 Antigravity CLI 登录")?;
            agy(&serde_json::from_str(&raw).map_err(|_| "请安装或升级 agy 并使用订阅账户登录")?)
        }
        "deepseek" | "gemini" => {
            let client = Client::builder()
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(15))
                .build()
                .map_err(|_| "无法初始化网络请求")?;
            if a.provider == "gemini" {
                return gemini::read(&client, a);
            }
            let request = client.get("https://api.deepseek.com/user/balance");
            let data = get(match new_key {
                Some(key) => request.bearer_auth(key),
                None => request.bearer_auth(secret(a)?),
            })
            .map_err(|e| {
                if e.starts_with("授权失效") {
                    "Key 验证失败，请检查后重试".to_string()
                } else {
                    e
                }
            })?;
            deepseek(&data)
        }
        _ => Err("Google AI Ultra 的第三方月额度独立计算，暂无已核实的官方读取接口".into()),
    }
}
mod gemini;
