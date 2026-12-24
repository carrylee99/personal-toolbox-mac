//! AI 额度独立于备忘 Vault。配置和采样按一个原子文件提交，密钥只存钥匙串。
use crate::{
    err, json, storage, string, windows, AppHandle, Emitter, Manager, Mutex, PathBuf, Reply, Value,
};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    thread,
    time::{Duration, Instant},
};
use tauri_plugin_notification::NotificationExt;
use uuid::Uuid;
mod providers;

const SERVICE: &str = "com.lixuhui.true-memory.quota";
const NAMES: [&str; 5] = ["codex", "agy", "gemini", "opencode", "deepseek"];
const DAY: i64 = 86400000;
fn now() -> i64 {
    chrono::Local::now().timestamp_millis()
}
fn uuid() -> String {
    Uuid::new_v4().to_string()
}
fn secret(a: &Account) -> Result<String, String> {
    if a.key.is_empty() {
        return Err("请先配置 API Key".into());
    }
    String::from_utf8(
        get_generic_password(SERVICE, &a.key)
            .map_err(|_| "无法读取钥匙串，请允许访问或重新设置 Key")?,
    )
    .map_err(|_| "密钥格式无效".into())
}
#[derive(Clone, Serialize, Deserialize)]
struct Metric {
    id: String,
    label: String,
    value: f64,
    unit: String,
    reset: Option<i64>,
    #[serde(default)]
    cached: Option<i64>,
}
// 组内的周期引用实际指标。禁用周期仅保留展示状态，不参与历史和提醒。
#[derive(Clone, Serialize, Deserialize)]
struct ModelSlot {
    group: String,
    period: String,
    id: String,
    disabled: bool,
}
#[derive(Clone, Serialize, Deserialize, Default)]
struct Reading {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    slots: Vec<ModelSlot>,
    metrics: Vec<Metric>,
    note: String,
    exhausted: bool,
}
impl Reading {
    fn add(&mut self, id: String, label: String, value: f64, unit: &str, reset: Option<i64>) {
        if !value.is_finite() || self.metrics.iter().any(|m| m.id == id) {
            return;
        }
        self.metrics.push(Metric {
            id,
            label,
            value,
            unit: unit.into(),
            reset,
            cached: None,
        })
    }
    fn finish(self, message: &str) -> Result<Self, String> {
        if self.metrics.is_empty() && self.slots.is_empty() {
            Err(message.into())
        } else {
            Ok(self)
        }
    }
}
#[derive(Clone, Serialize, Deserialize, Default)]
struct Account {
    id: String,
    provider: String,
    name: String,
    source: String,
    login: String,
    key: String,
    enabled: bool,
    threshold: f64,
    version: u64,
    updated: i64,
    // 同一重置点只主动查询一次。失败保留读数，后续仍可按常规间隔或手动重试。
    #[serde(skip)]
    query_started: i64,
    error: String,
    reading: Reading,
    // 每种指标按半小时保留末次成功快照，不把采样之间的空白当成零。
    history: HashMap<String, Vec<(i64, f64)>>,
    alerts: HashMap<String, bool>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Settings {
    interval: u64,
    notify: bool,
    recover: bool,
    quiet: bool,
    start: String,
    end: String,
    order: Vec<String>,
    hidden: Vec<String>,
    picks: HashMap<String, String>,
    // 旧配置没有该字段，保持刘海默认展示 Claude / GPT 共享额度。
    #[serde(default, rename = "hideNotchClaude")]
    hide_notch_claude: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            interval: 5,
            notify: true,
            recover: true,
            quiet: true,
            start: "22:00".into(),
            end: "08:00".into(),
            order: NAMES.iter().map(|k| k.to_string()).collect(),
            hidden: vec![],
            picks: HashMap::new(),
            hide_notch_claude: false,
        }
    }
}
impl Settings {
    fn muted(&self, time: &str) -> bool {
        let (start, end) = (self.start.as_str(), self.end.as_str());
        self.quiet
            && if start > end {
                time >= start || time < end
            } else {
                time >= start && time < end
            }
    }
    fn check(&self) -> Result<(), String> {
        if ![0, 1, 5, 10, 15, 30, 60].contains(&self.interval)
            || self.order.len() != 5
            || NAMES.iter().any(|n| !self.order.iter().any(|p| p == n))
            || [&self.start, &self.end]
                .iter()
                .any(|v| v.len() != 5 || chrono::NaiveTime::parse_from_str(v, "%H:%M").is_err())
        {
            return Err("刷新间隔、免打扰时间或平台顺序有误".into());
        }
        Ok(())
    }
}
#[derive(Clone, Default, Serialize, Deserialize)]
struct Data {
    accounts: Vec<Account>,
    settings: Settings,
}
pub struct Monitor {
    enabled: bool,
    generation: u64,
    path: PathBuf,
    data: Data,
    error: String,
    connecting: Option<String>,
    active: HashSet<String>,
    queue: VecDeque<String>,
    workers: usize,
    next: Instant,
    scheduler: Option<thread::Thread>,
}
impl Monitor {
    fn open(home: &std::path::Path) -> Self {
        let path = home.join("ai-quota.json");
        let loaded = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<Data>(&bytes).map_err(err),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Data::default()),
            Err(e) => Err(err(e)),
        };
        let mut error = String::new();
        let data = loaded
            .and_then(|v| {
                v.settings.check()?;
                Ok(v)
            })
            .unwrap_or_else(|_| {
                error = "额度文件无法读取，已保留原文件".into();
                Data::default()
            });
        Self {
            enabled: true,
            generation: 0,
            path,
            data,
            error,
            connecting: None,
            active: HashSet::new(),
            queue: VecDeque::new(),
            workers: 0,
            next: Instant::now(),
            scheduler: None,
        }
    }
    fn commit(&mut self, data: Data) -> Result<(), String> {
        if !self.error.is_empty() {
            return Err(self.error.clone());
        }
        storage::atomic(&self.path, &serde_json::to_vec(&data).map_err(err)?)?;
        self.data = data;
        if let Some(scheduler) = &self.scheduler {
            scheduler.unpark();
        }
        Ok(())
    }
    fn snapshot(&self, main: bool) -> Value {
        let accounts:Vec<_>=self.data.accounts.iter().map(|a|{
            let mut v=json!({"id":a.id,"name":a.name,"provider":a.provider,"enabled":a.enabled,"threshold":a.threshold,
              "updated":a.updated,"error":a.error,"reading":a.reading,"busy":self.active.contains(&a.id)});
            if main{
                v["source"]=json!(a.source);v["login"]=json!(a.login);v["hasKey"]=json!(!a.key.is_empty());v["version"]=json!(a.version);
            }
            v
        }).collect();
        json!({"accounts":accounts,"settings":self.data.settings,"error":self.error,"busy":!self.active.is_empty(),"shortcutReady":windows::quota_available()})
    }
    // 首次连接只收集必要的授权信息，名称和提醒阈值由本机生成。
    fn candidate(&self, v: &Value) -> Result<Account, String> {
        if !self.error.is_empty() {
            return Err(self.error.clone());
        }
        let provider = string(&v["provider"]);
        let id = string(&v["id"]);
        let adding = id.is_empty();
        let (name, threshold) = if adding {
            let base = match provider {
                "codex" => "Codex",
                "agy" => "Antigravity",
                "deepseek" => "DeepSeek",
                "gemini" => "Gemini API",
                _ => return Err("此平台暂不支持添加".into()),
            };
            let mut name = base.to_owned();
            let mut n = 1;
            while self
                .data
                .accounts
                .iter()
                .any(|a| a.provider == provider && a.name == name)
            {
                n += 1;
                name = format!("{base} {n}");
            }
            let threshold = match provider {
                "deepseek" => 10.,
                "gemini" => 0.,
                _ => 20.,
            };
            (name, threshold)
        } else {
            (
                string(&v["name"]).trim().to_owned(),
                v["threshold"].as_f64().ok_or("请填写提醒阈值")?,
            )
        };
        if !NAMES.contains(&provider)
            || name.is_empty()
            || name.chars().count() > 32
            || !(0.0..=if provider == "deepseek" {
                1000000.
            } else {
                100.
            })
                .contains(&threshold)
        {
            return Err("账户名或提醒阈值无效".into());
        }
        let source = string(&v["source"]).trim().trim_end_matches('/');
        let login = string(&v["login"]).trim();
        if adding && provider == "gemini" && (source.is_empty() || !string(&v["secret"]).is_empty())
        {
            return Err("请选择已授权的 Google Cloud 项目".into());
        }
        if !string(&v["source"]).trim().is_empty() && source.is_empty() {
            return Err("请选择独立的登录目录".into());
        }
        if !source.is_empty() {
            if provider == "gemini" {
                if source.len() > 64
                    || !source
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
                {
                    return Err("请填写 Google Cloud 项目 ID".into());
                }
            } else if !matches!(provider, "agy" | "codex")
                || !PathBuf::from(source).is_absolute()
                || !PathBuf::from(source).is_dir()
            {
                return Err("请填写已登录的本地目录绝对路径".into());
            }
        }
        if !login.is_empty()
            && (provider != "gemini" || !login.contains('@') || login.contains(char::is_whitespace))
        {
            return Err("请输入 gcloud 账户邮箱".into());
        }
        if self.data.accounts.iter().any(|a| {
            a.id != id
                && a.provider == provider
                && (a.name == name
                    || match provider {
                        "codex" | "agy" => providers::same_login(provider, &a.source, source),
                        "gemini" => !source.is_empty() && a.source == source,
                        _ => false,
                    })
        }) {
            return Err("同平台名称或授权来源重复，同一个项目只统计一次".into());
        }
        let mut a = if adding {
            Account {
                id: uuid(),
                provider: provider.into(),
                ..Default::default()
            }
        } else {
            self.data
                .accounts
                .iter()
                .find(|a| a.id == id)
                .cloned()
                .ok_or("账户已移除")?
        };
        if a.provider != provider || a.version != v["version"].as_u64().unwrap_or(0) {
            return Err("账户已变化，请重新打开".into());
        }
        let key = string(&v["secret"]).trim();
        if !key.is_empty()
            && (!matches!(provider, "deepseek" | "gemini")
                || key.len() > 1024
                || !key.bytes().all(|b| b.is_ascii_graphic()))
        {
            return Err("API Key 格式有误".into());
        }
        let clear = v["clearKey"] == true;
        if (provider == "deepseek" || provider == "gemini" && source.is_empty())
            && key.is_empty()
            && (a.key.is_empty() || clear)
        {
            return Err("需要 API Key 或已授权项目".into());
        }
        if a.source != source || a.login != login || !key.is_empty() || clear {
            a.updated = 0;
            a.reading = Reading::default();
            a.error.clear();
            a.history.clear();
            a.alerts.clear();
        }
        a.source = source.into();
        a.login = login.into();
        a.name = name;
        a.enabled = adding || v["enabled"] == true;
        a.threshold = threshold;
        a.version += 1;
        Ok(a)
    }

    fn save_account(
        &mut self,
        v: &Value,
        first: Option<Reading>,
    ) -> Result<(String, Vec<String>), String> {
        // 验证期间列表可能已变化，提交前再检查一次，避免覆盖账户和历史。
        let mut a = self.candidate(v)?;
        let adding = string(&v["id"]).is_empty();
        if adding != first.is_some() {
            return Err("新增账户需要先验证连接".into());
        }
        let notices = match first {
            Some(reading) => a.record(reading, &self.data.settings, now()),
            None => vec![],
        };
        let old_key = a.key.clone();
        if v["clearKey"] == true {
            a.key.clear();
        }
        let key = string(&v["secret"]).trim();
        // 先写入全新条目，文件提交失败时保留之前仍能使用的登录。
        if !key.is_empty() {
            a.key = uuid();
            set_generic_password(SERVICE, &a.key, key.as_bytes())
                .map_err(|_| "钥匙串写入失败，账户未修改")?;
        }
        let next_key = a.key.clone();
        let id = a.id.clone();
        let mut data = self.data.clone();
        if adding {
            data.accounts.push(a);
        } else if let Some(current) = data.accounts.iter_mut().find(|old| old.id == id) {
            *current = a;
        }
        if let Err(e) = self.commit(data) {
            if !key.is_empty() {
                let _ = delete_generic_password(SERVICE, &next_key);
            }
            return Err(e);
        }
        if !old_key.is_empty() && old_key != next_key {
            remove_key(&old_key)?;
        }
        Ok((id, notices))
    }

    fn begin_connect(&mut self, v: &Value) -> Result<Account, String> {
        let attempt = string(&v["attempt"]);
        if !string(&v["id"]).is_empty() || attempt.is_empty() || attempt.len() > 80 {
            return Err("无效连接请求".into());
        }
        if self.connecting.is_some() {
            return Err("已有连接正在验证，请稍后重试".into());
        }
        let a = self.candidate(v)?;
        self.connecting = Some(attempt.to_owned());
        Ok(a)
    }

    fn finish_connect(
        &mut self,
        v: &Value,
        result: Result<Reading, String>,
    ) -> Result<(String, Vec<String>), String> {
        if self.connecting.as_deref() != Some(string(&v["attempt"])) {
            return Err("连接已取消".into());
        }
        self.connecting = None;
        self.save_account(v, Some(result?.finish("暂时没有可用读数")?))
    }
}
fn remove_key(key: &str) -> Result<(), String> {
    if !key.is_empty() {
        if let Err(e) = delete_generic_password(SERVICE, key) {
            if e.code() != -25300 {
                return Err("已更新账户，旧凭据清理失败，请在钥匙串访问中检查".into());
            }
        }
    }
    Ok(())
}

impl Account {
    // 一次查询会返回该账户的所有模型，取尚未查询过的最早重置点来调度。
    fn next_reset(&self) -> Option<i64> {
        if !self.enabled || !matches!(self.provider.as_str(), "codex" | "agy") {
            return None;
        }
        self.reading
            .metrics
            .iter()
            .filter_map(|m| m.reset)
            .filter(|&t| t > self.query_started)
            .min()
    }

    fn record(&mut self, mut reading: Reading, settings: &Settings, at: i64) -> Vec<String> {
        let mut alerts = Vec::new();
        let muted = settings.muted(&chrono::Local::now().format("%H:%M").to_string());
        if self.provider == "gemini" && !reading.note.is_empty() {
            for m in &self.reading.metrics {
                if !reading.metrics.iter().any(|new| new.id == m.id) {
                    let mut old = m.clone();
                    old.cached = Some(old.cached.unwrap_or(self.updated));
                    reading.metrics.push(old)
                }
            }
        }
        self.updated = at;
        self.error.clear();
        for m in &reading.metrics {
            if m.cached.is_some() {
                continue;
            }
            if m.unit != "上限" {
                let history = self.history.entry(m.id.clone()).or_default();
                if history
                    .last()
                    .is_some_and(|(t, _)| t / 1800000 == at / 1800000)
                {
                    history.pop();
                }
                history.push((at, m.value));
            }
            if !matches!(m.unit.as_str(), "%" | "次剩余") && !m.id.ends_with(":total_balance") {
                continue;
            }
            let low = reading.exhausted || m.value <= self.threshold;
            let was = self.alerts.insert(m.id.clone(), low);
            if !muted
                && ((low && was != Some(true) && settings.notify)
                    || (!low && was == Some(true) && settings.recover))
            {
                alerts.push(format!(
                    "{} · {}{}（{:.2} {}）",
                    self.name,
                    m.label,
                    if low { "偏低" } else { "已恢复" },
                    m.value,
                    m.unit
                ));
            }
        }
        self.history.retain(|_, rows| {
            rows.retain(|(t, _)| *t >= at - 30 * DAY);
            !rows.is_empty()
        });
        self.reading = reading;
        alerts
    }
}
fn notify(app: &AppHandle, notices: Vec<String>) {
    if !notices.is_empty()
        && app
            .state::<Mutex<Monitor>>()
            .lock()
            .is_ok_and(|m| m.enabled)
    {
        let _ = app
            .notification()
            .builder()
            .title("AI 额度管理")
            .body(notices.join("\n"))
            .show();
    }
}
fn changed(app: &AppHandle) {
    for w in ["notch", "main"] {
        let _ = app.emit_to(w, "quota:changed", ());
    }
}
impl Monitor {
    fn switch(&mut self, enabled: bool) {
        if self.enabled == enabled {
            return;
        }
        self.enabled = enabled;
        self.generation += 1;
        self.connecting = None;
        // 排队的任务直接取消，正在执行的查询按代数丢弃回包，不更新历史和提醒。
        for id in self.queue.drain(..) {
            self.active.remove(&id);
        }
        self.next = Instant::now();
        if let Some(thread) = &self.scheduler {
            thread.unpark();
        }
    }
    fn enqueue(&mut self, only: &str, scheduled: bool, at: i64) -> usize {
        if !self.enabled {
            return 0;
        }
        let interval = self.data.settings.interval;
        if scheduled && interval == 0 {
            return 0;
        }
        let reset_only = scheduled && Instant::now() < self.next;
        if only.is_empty() && !reset_only {
            self.next = Instant::now() + Duration::from_secs(interval * 60)
        }
        let mut added = 0;
        for a in &self.data.accounts {
            if a.enabled
                && a.provider != "opencode"
                && (only.is_empty() || only == a.id)
                && (!reset_only || a.next_reset().is_some_and(|t| t <= at))
                && self.active.insert(a.id.clone())
            {
                self.queue.push_back(a.id.clone());
                added += 1;
            }
        }
        added
    }

    fn sleep_until_refresh(&self, at: i64) -> Duration {
        // 保留原有的休眠唤醒检查频率。新读数写入时提前唤醒，重新计算最近的重置点。
        let limit = Duration::from_secs(15);
        if self.data.settings.interval == 0 {
            return limit;
        }
        self.data
            .accounts
            .iter()
            .filter(|a| !self.active.contains(&a.id))
            .filter_map(Account::next_reset)
            .map(|t| Duration::from_millis((t - at).max(0) as u64))
            .fold(
                limit.min(self.next.saturating_duration_since(Instant::now())),
                Duration::min,
            )
    }
}
fn refresh(app: &AppHandle, only: &str, scheduled: bool) -> Result<(), String> {
    let state = app.state::<Mutex<Monitor>>();
    let workers = {
        let mut m = state.lock().map_err(err)?;
        if m.enqueue(only, scheduled, now()) == 0 {
            return Ok(());
        }
        let count = (2 - m.workers).min(m.queue.len());
        m.workers += count;
        count
    };
    changed(app);
    for _ in 0..workers {
        let handle = app.clone();
        thread::spawn(move || run_queue(handle));
    }
    Ok(())
}
// 自动与手动刷新共用两个查询位置。排队时仅保留 ID，轮到时再确认账户状态。
fn run_queue(handle: AppHandle) {
    let state = handle.state::<Mutex<Monitor>>();
    loop {
        let (job, generation) = {
            let Ok(mut m) = state.lock() else { return };
            let Some(id) = m.queue.pop_front() else {
                m.workers -= 1;
                return;
            };
            let Some(a) = m.data.accounts.iter_mut().find(|a| a.enabled && a.id == id) else {
                m.active.remove(&id);
                drop(m);
                changed(&handle);
                continue;
            };
            // 在真正发出请求时记录，避免在途请求跨过重置点时漏刷。
            a.query_started = now();
            (
                Account {
                    id,
                    version: a.version,
                    provider: a.provider.clone(),
                    source: a.source.clone(),
                    login: a.login.clone(),
                    key: a.key.clone(),
                    ..Default::default()
                },
                m.generation,
            )
        };
        let response = providers::read(&job);
        let Ok(mut m) = state.lock() else { break };
        m.active.remove(&job.id);
        if generation != m.generation {
            let enabled = m.enabled;
            let retry = enabled && m.data.settings.interval != 0;
            drop(m);
            if retry {
                let _ = refresh(&handle, &job.id, false);
            } else if enabled {
                changed(&handle);
            }
            continue;
        }
        let mut data = m.data.clone();
        // 查询期间移除、重设或停用账户，丢弃过期回包。
        let Some(a) = data
            .accounts
            .iter_mut()
            .find(|a| a.id == job.id && a.version == job.version && a.enabled)
        else {
            drop(m);
            changed(&handle);
            let _ = refresh(&handle, &job.id, false);
            continue;
        };
        let notices = match response {
            Ok(reading) => a.record(reading, &data.settings, now()),
            Err(e) => {
                a.error = e;
                vec![]
            }
        };
        let saved = m.commit(data);
        drop(m);
        if let Err(e) = saved {
            let _ = handle.emit_to("main", "quota:error", format!("额度保存失败 · {e}"));
        } else {
            notify(&handle, notices);
        }
        changed(&handle);
    }
}
pub fn set_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    app.state::<Mutex<Monitor>>()
        .lock()
        .map_err(err)?
        .switch(enabled);
    Ok(())
}
pub fn start(app: &AppHandle, home: &std::path::Path, enabled: bool) {
    let mut monitor = Monitor::open(home);
    monitor.enabled = enabled;
    app.manage(Mutex::new(monitor));
    let handle = app.clone();
    thread::spawn(move || {
        let state = handle.state::<Mutex<Monitor>>();
        if let Ok(mut m) = state.lock() {
            m.scheduler = Some(thread::current());
        }
        loop {
            let _ = refresh(&handle, "", true);
            let Ok(m) = state.lock() else { break };
            if !m.enabled {
                drop(m);
                thread::park();
                continue;
            }
            let delay = m.sleep_until_refresh(now());
            drop(m);
            thread::park_timeout(delay);
        }
    });
}
pub fn dispatch(app: &AppHandle, op: &str, v: &Value, main: bool) -> Reply {
    let state = app.state::<Mutex<Monitor>>();
    let mut m = state.lock().map_err(err)?;
    if !m.enabled {
        return Err("AI 额度管理已关闭".into());
    }
    if op == "quota:open" {
        drop(m);
        windows::close(app)?;
        windows::open_quota(app, v.clone())?;
        return Ok(Value::Null);
    }
    if op == "quota:refresh" {
        drop(m);
        refresh(app, if main { string(&v["id"]) } else { "" }, false)?;
        return Ok(Value::Null);
    }
    if op == "quota:list" {
        return Ok(m.snapshot(main));
    }
    if !main {
        return Err("仅主窗口可管理额度".into());
    }
    match op {
        "quota:directory" => {
            drop(m);
            let folder = rfd::FileDialog::new()
                .set_title("选择已登录的独立账户目录")
                .pick_folder();
            return Ok(json!(folder));
        }
        "quota:tools" => return Ok(providers::tools()),
        "quota:guide" | "quota:projects" => {
            drop(m);
            return if op == "quota:guide" {
                providers::guide(string(&v["provider"]))
            } else {
                providers::projects()
            };
        }
        "quota:cancel" => {
            if m.connecting.as_deref() == Some(string(&v["attempt"])) {
                m.connecting = None;
            }
            return Ok(Value::Null);
        }
        "quota:connect" => {
            let candidate = m.begin_connect(v)?;
            drop(m);
            // 先查真实额度，验证不写钥匙串、不占用刷新锁。成功读数直接成为首个采样。
            let result = providers::query(&candidate, v["secret"].as_str().map(str::trim));
            let (id, notices) = state.lock().map_err(err)?.finish_connect(v, result)?;
            notify(app, notices);
            changed(app);
            return Ok(json!(id));
        }
        _ => {}
    }
    let mut target: Option<String> = None;
    let id = string(&v["id"]);
    match op {
        "quota:history" => {
            let a = m
                .data
                .accounts
                .iter()
                .find(|a| a.id == id)
                .ok_or("账户已移除")?;
            return Ok(json!(a.history));
        }
        "quota:save" => {
            if id.is_empty() {
                return Err("请从添加平台入口验证连接".into());
            }
            let result = m.save_account(v, None);
            if let Err(e) = result {
                drop(m);
                changed(app);
                return Err(e);
            }
            target = Some(id.into());
        }
        "quota:settings" => {
            let mut data = m.data.clone();
            let settings: Settings = serde_json::from_value(v.clone()).map_err(|_| "设置无效")?;
            settings.check()?;
            data.settings = settings;
            m.commit(data)?;
            m.next = Instant::now() + Duration::from_secs(m.data.settings.interval * 60);
        }
        "quota:move" | "quota:remove" | "quota:enable" => {
            let mut data = m.data.clone();
            let i = data
                .accounts
                .iter()
                .position(|a| a.id == id)
                .ok_or("账户已移除")?;
            let mut key = None;
            match op {
                "quota:remove" => {
                    key = Some(data.accounts.remove(i).key);
                    data.settings.picks.retain(|_, v| v != id);
                }
                "quota:enable" => {
                    let a = &mut data.accounts[i];
                    a.enabled = v["enabled"] == true;
                    a.version += 1;
                    if a.enabled {
                        target = Some(id.into())
                    }
                }
                _ => {
                    let j = if v["direction"] == -1 {
                        i.saturating_sub(1)
                    } else {
                        (i + 1).min(data.accounts.len() - 1)
                    };
                    data.accounts.swap(i, j);
                }
            }
            m.commit(data)?;
            if let Some(key) = key {
                if let Err(e) = remove_key(&key) {
                    drop(m);
                    changed(app);
                    return Err(e);
                }
            }
        }
        _ => return Err("未知额度操作".into()),
    }
    drop(m);
    changed(app);
    if let Some(ref id) = target {
        refresh(app, id, false)?
    }
    Ok(json!(target))
}
