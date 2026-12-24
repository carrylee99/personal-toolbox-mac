use super::*;
use notify::{RecursiveMode, Watcher};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
};

pub fn atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("无效路径")?;
    fs::create_dir_all(dir).map_err(err)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    tmp.write_all(bytes).map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist(path).map_err(err)?;
    Ok(())
}

fn read(path: &Path, default: Value) -> Reply {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(err),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(default),
        Err(e) => Err(err(e)),
    }
}

fn io(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        "ENOENT".to_string()
    } else {
        err(e)
    }
}

pub struct Store {
    pub home: PathBuf,
    pub config: Value,
    pub quick: Value,
    pub saving: bool,
    buffers: HashMap<String, String>,
    watcher: Option<notify::RecommendedWatcher>,
    // 只保留当前目录的短期撤销凭据，不修改备忘文件格式。
    restores: HashMap<String, memo::Restore>,
}

impl Store {
    pub fn open(home: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&home).map_err(err)?;
        let file = home.join("config.json");
        let mut config = read(
            &file,
            json!({
                "theme":"dark","appearanceVersion":1,"openAtLogin":false,
                "notch":{"enabled":true,"hoverDelayMs":2000},
                "shortcuts":{"quickMemo":"Alt+Shift+Q","openMain":"Alt+Shift+M","notch":"Alt+Shift+T"},
                "vaultPath":home.join("Vault"),
                "memo":{"quickMemoEnterToSave":true,"quickMemoDateSeparator":"---","quickMemoGroupSeparator":"#",
                "deadlineNotify":{"enabled":false,"channels":{"macos":true,"feishu":false}},
                "feishu":{"enabled":false,"webhookUrl":"","secret":"","pushScope":"all_pending","pushTime":"09:00",
                  "pushTimes":["09:00"],"lastPushedDate":"","lastPushedTimes":[]}}
            }),
        )?;
        if !config["vaultPath"].is_string()
            || !config["shortcuts"].is_object()
            || !config["memo"].is_object()
        {
            return Err("设置文件格式错误，已保留原文件".into());
        }
        config["configPath"] = json!(file);
        let store = Self {
            home,
            config,
            quick: Value::Null,
            saving: false,
            buffers: HashMap::new(),
            watcher: None,
            restores: HashMap::new(),
        };
        if store.vault() == store.home.join("Vault") {
            fs::create_dir_all(store.vault()).map_err(err)?;
        }
        if !store.vault().is_dir() {
            return Err("数据目录不可用，请检查挂载状态".into());
        }
        store.ensure_dir()?;
        if !file.exists() {
            store.save_config(&store.config)?;
        }
        Ok(store)
    }
    pub fn vault(&self) -> PathBuf {
        PathBuf::from(string(&self.config["vaultPath"]))
    }
    pub fn save_config(&self, next: &Value) -> Result<(), String> {
        atomic(
            &self.home.join("config.json"),
            &serde_json::to_vec_pretty(next).map_err(err)?,
        )
    }
    fn ensure_dir(&self) -> Result<PathBuf, String> {
        let dir = self.safe(".personal-toolbox")?;
        fs::create_dir_all(&dir).map_err(err)?;
        Ok(dir)
    }
    pub fn watch(&mut self, app: &tauri::AppHandle) -> Result<(), String> {
        let handle = app.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(e) = event {
                    if !matches!(e.kind, notify::EventKind::Access(_))
                        && e.paths.iter().any(|p| p.ends_with("memo.json"))
                    {
                        let _ = handle.emit("memo:changed", ());
                    }
                }
            })
            .map_err(err)?;
        watcher
            .watch(&self.ensure_dir()?, RecursiveMode::NonRecursive)
            .map_err(err)?;
        // 重新选择已由新版创建的自定义目录时允许恢复，拒绝直接接管旧版目录。
        atomic(&self.ensure_dir()?.join("true-memory-v2"), b"2")?;
        self.watcher = Some(watcher);
        self.restores.clear();
        Ok(())
    }
    // 仅允许当前 Vault 下的相对路径。符号链接不能将读写重定向到旧版数据或目录之外。
    fn safe(&self, rel: &str) -> Result<PathBuf, String> {
        let mut target = self.vault().canonicalize().map_err(err)?;
        for part in Path::new(rel).components() {
            let Component::Normal(name) = part else {
                return Err("无效相对路径".into());
            };
            target.push(name);
            if target.is_symlink() {
                return Err("不支持链接文件".into());
            }
        }
        Ok(target)
    }
    pub fn notes(&self) -> Reply {
        let mut data = read(
            &self.safe(".personal-toolbox/memo.json")?,
            json!({"notes":[],"groups":[]}),
        )?;
        if data["groups"].is_null() && data["notes"].is_array() {
            data["groups"] = json!([]);
        }
        if !data["notes"].is_array() || !data["groups"].is_array() {
            return Err("备忘文件格式错误，已保留原文件".into());
        }
        Ok(data)
    }
    pub fn save_notes(&self, data: &Value) -> Result<(), String> {
        if !data["notes"].is_array() || !data["groups"].is_array() {
            return Err("备忘格式错误".into());
        }
        atomic(
            &self.safe(".personal-toolbox/memo.json")?,
            &serde_json::to_vec_pretty(data).map_err(err)?,
        )
    }
    pub fn memo(&mut self, op: &str, args: &Value) -> Reply {
        self.restores.retain(|_, batch| !batch.expired());
        let mut data = self.notes()?;
        let result = match op {
            "memo:restoreDelayed" => {
                // 一批任务共用一次互斥读改写，整批落盘成功后才开放撤销。
                let batch =
                    memo::restore_delayed(&mut data, &args[0], &self.config["memo"]["autoDelay"])?;
                self.save_notes(&data)?;
                let token = uuid::Uuid::new_v4().to_string();
                self.restores.insert(token.clone(), batch);
                return Ok(json!(token));
            }
            "memo:undoRestore" => {
                let token = string(&args[0]);
                let batch = self.restores.get(token).ok_or("撤销已过期")?;
                batch.undo(&mut data)?;
                self.save_notes(&data)?;
                self.restores.remove(token);
                return Ok(Value::Null);
            }
            "memo:listData" => {
                // 仅将分类规则随快照交给刘海，不暴露提醒凭据或写入备忘文件。
                let mut result = memo::ordered(&data);
                result["autoDelay"] = self.config["memo"]["autoDelay"].clone();
                return Ok(result);
            }
            "memo:listNotes" => return Ok(memo::ordered(&data)["notes"].take()),
            "memo:snapshot" => return Ok(data),
            "memo:replace" => {
                if args[0] != data {
                    return Err("备忘已变化，请重新导入".into());
                }
                data = args[1].clone();
                Value::Null
            }
            _ => memo::edit(&mut data, op, args)?,
        };
        self.save_notes(&data)?;
        Ok(result)
    }
    fn path(&self, file: &str, write: bool) -> Result<PathBuf, String> {
        if file == "/cache/poems.json" {
            return Ok(self.home.join("daily-poem-cache.json"));
        }
        let rel = file.strip_prefix("/vault/").ok_or("无效目录")?;
        let allowed = matches!(
            rel,
            ".personal-toolbox/smoke.json" | ".personal-toolbox/time-rules.json"
        ) || rel.starts_with(".personal-toolbox/smoke.json.bak-")
            || (!write && rel == ".obsidian/plugins/smoke-test-recorder/data.json")
            || rel.starts_with(".obsidian/plugins/smoke-test-recorder/data.json.bak-")
            || ((rel.starts_with("Smoke Tests/") || rel == "Smoke Tests")
                && (rel.ends_with(".md") || !write && !rel.contains("/.")));
        if !allowed {
            return Err("文件不在允许的业务目录内".into());
        }
        self.safe(rel)
    }
    pub fn file(&mut self, op: &str, args: &Value, quick: bool) -> Reply {
        let file = string(&args[0]);
        let other = string(&args[1]);
        let rule = "/vault/.personal-toolbox/time-rules.json";
        let temporary = "/vault/.personal-toolbox/time-rules.json.tmp-1";
        if quick
            && !(file == rule && op == "file:read"
                || file == temporary
                    && (op == "file:write" || op == "file:rename" && other == rule))
        {
            return Err("极速备忘无权操作此文件".into());
        }
        // 对话框只向页面交付内存中的内容，不暴露任意文件读写接口。
        if op == "file:read" && file.starts_with("/import/") {
            return self
                .buffers
                .remove(file)
                .map(Value::String)
                .ok_or_else(|| "导入内容已过期".into());
        }
        if op == "file:write"
            && matches!(
                file,
                "/export/memo.json"
                    | "/export/summary.md"
                    | "/vault/.personal-toolbox/time-rules.json.tmp-1"
            )
        {
            self.buffers.insert(file.into(), other.into());
            return Ok(Value::Null);
        }
        if op == "file:rename" && file == temporary && other == rule {
            let bytes = self.buffers.remove(file).ok_or("规则内容已过期")?;
            atomic(&self.path(rule, true)?, bytes.as_bytes())?;
            return Ok(Value::Null);
        }
        let p = self.path(
            file,
            matches!(op, "file:write" | "file:remove" | "file:rename"),
        )?;
        match op {
            "file:read" => return Ok(Value::String(fs::read_to_string(p).map_err(io)?)),
            "file:write" => atomic(&p, other.as_bytes())?,
            "file:stat" => {
                return Ok(json!(fs::metadata(p)
                    .map_err(io)?
                    .modified()
                    .map_err(io)?
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(err)?
                    .as_millis() as u64))
            }
            "file:remove" if file.ends_with(".md") => fs::remove_file(p).map_err(io)?,
            "file:copy" | "file:rename" => {
                let to = self.path(other, true)?;
                atomic(&to, &fs::read(&p).map_err(io)?)?;
                if op == "file:rename" && p != to && file.ends_with(".md") {
                    fs::remove_file(p).map_err(io)?;
                }
            }
            "file:list" => {
                let mut rows = vec![];
                for entry in fs::read_dir(p).map_err(io)? {
                    let e = entry.map_err(io)?;
                    let kind = e.file_type().map_err(io)?;
                    if !kind.is_symlink() {
                        rows.push(json!([e.file_name().to_string_lossy(), kind.is_dir()]));
                    }
                }
                return Ok(json!(rows));
            }
            _ => return Err("无效文件操作".into()),
        }
        Ok(Value::Null)
    }
    pub fn dialog(&mut self, op: &str, args: &Value) -> Reply {
        let md = op.ends_with("Markdown") || op == "dialog:markdown";
        let (kind, ext) = if md {
            ("Markdown", "md")
        } else {
            ("JSON", "json")
        };
        let dialog = rfd::FileDialog::new()
            .add_filter(
                kind,
                if md {
                    &["md", "markdown"][..]
                } else {
                    &["json"][..]
                },
            )
            .set_directory(self.vault());
        if matches!(op, "dialog:markdown" | "dialog:json") {
            let Some(path) = dialog.pick_file() else {
                return Ok(Value::Null);
            };
            let key = format!(
                "/import/{}",
                path.file_name().ok_or("无效文件")?.to_string_lossy()
            );
            self.buffers
                .insert(key.clone(), fs::read_to_string(path).map_err(err)?);
            return Ok(json!(key));
        }
        let file = if md {
            "/export/summary.md"
        } else {
            "/export/memo.json"
        };
        let data = self.buffers.remove(file).ok_or("没有导出内容")?;
        let name = if md {
            format!(
                "{}-冒烟记录导出.md",
                string(&args[0]).replace(['/', '：', ':'], "-")
            )
        } else if args[0] == true {
            "memo-import-sample.json".into()
        } else {
            format!(
                "memo-export-{}.json",
                chrono::Local::now().format("%Y-%m-%d")
            )
        };
        let Some(mut path) = dialog.set_file_name(name).save_file() else {
            return Ok(Value::Null);
        };
        if path.extension().is_none() {
            path.set_extension(ext);
        }
        atomic(&path, data.as_bytes())?;
        Ok(json!(path))
    }
}
