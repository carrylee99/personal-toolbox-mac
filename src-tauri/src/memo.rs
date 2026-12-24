use crate::{json, string, Reply, Value};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

const COLORS: [&str; 7] = [
    "#9bafff", "#80d2aa", "#e9c27d", "#c0a6ef", "#e6a8c4", "#86cbd8", "#a1a3ae",
];

pub fn ordered(data: &Value) -> Value {
    let mut copy = data.clone();
    if let Some(notes) = copy["notes"].as_array_mut() {
        notes.sort_by_key(|n| std::cmp::Reverse(n["updatedAt"].as_i64().unwrap_or_default()));
    }
    copy
}

pub fn edit(data: &mut Value, op: &str, args: &Value) -> Reply {
    let a = &args[0];
    let id = string(a);
    let now = chrono::Local::now().timestamp_millis();
    let groups = data["groups"].as_array_mut().ok_or("分组文件格式错误")?;
    match op {
        "memo:saveGroup" => {
            let name = string(&a["name"]).trim().nfc().collect::<String>();
            if name.is_empty()
                || name.chars().count() > 24
                || name.contains(['\t', '\n', '\r'])
                || matches!(name.as_str(), "全部" | "未分组")
            {
                return Err("请输入有效的分组名称，最长 24 个字符".into());
            }
            let color = a["color"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(COLORS[0]);
            if !COLORS.contains(&color) {
                return Err("请选择有效的分组颜色".into());
            }
            if groups.iter().any(|g| {
                g["id"] != a["id"] && string(&g["name"]).to_lowercase() == name.to_lowercase()
            }) {
                return Err("该分组名称已存在".into());
            }
            let key = string(&a["id"]);
            let mut group = json!({"name":name,"color":color,"pinned":a["pinned"]!=false});
            if key.is_empty() {
                group["id"] = json!(format!("memo/group/{}", Uuid::new_v4()));
                groups.push(group.clone());
            } else {
                group["id"] = json!(key);
                *groups
                    .iter_mut()
                    .find(|g| g["id"] == key)
                    .ok_or("分组已不存在")? = group.clone();
            }
            return Ok(group);
        }
        "memo:moveGroup" => {
            let pos = groups
                .iter()
                .position(|g| g["id"] == id)
                .ok_or("分组已不存在")?;
            let next = match string(&args[1]) {
                "up" => pos.saturating_sub(1),
                "down" => (pos + 1).min(groups.len() - 1),
                _ => return Err("无效排序方向".into()),
            };
            groups.swap(pos, next);
            return Ok(Value::Null);
        }
        "memo:deleteGroup" => {
            groups.retain(|g| g["id"] != id);
            // 删除分组不更新任务时间，避免延期项重新进入刘海。
            for note in data["notes"].as_array_mut().ok_or("备忘格式错误")? {
                if note["groupId"] == id {
                    note["groupId"] = json!("");
                }
            }
            return Ok(Value::Null);
        }
        _ => {}
    }
    let creating = op == "memo:createNote";
    let patch = if creating { a } else { &args[1] };
    let group = string(&patch["groupId"]).trim();
    if !group.is_empty() && !groups.iter().any(|g| g["id"] == group) {
        return Err("该分组已不存在，请重新选择分组".into());
    }
    let notes = data["notes"].as_array_mut().ok_or("备忘文件格式错误")?;
    if op == "memo:deleteNote" {
        notes.retain(|n| n["id"] != id);
        return Ok(Value::Null);
    }
    let mut new = json!({"id":format!("memo/note/{}",Uuid::new_v4()),"createdAt":now,"completed":false,
        "completedAt":null,"deadlineNotifiedAt":null,"dueAt":null,"groupId":"","detail":""});
    let note = if creating {
        &mut new
    } else {
        notes
            .iter_mut()
            .find(|n| n["id"] == id)
            .ok_or("备忘已不存在")?
    };
    match op {
        "memo:toggleNote" => {
            let done = patch.as_bool().ok_or("无效完成状态")?;
            if note["completed"] == done {
                return Ok(note.clone());
            }
            note["completed"] = json!(done);
            note["completedAt"] = if done { json!(now) } else { Value::Null };
            if !done && note["dueAt"].as_i64().unwrap_or(0) > now {
                note["deadlineNotifiedAt"] = Value::Null;
            }
        }
        "memo:createNote" | "memo:updateNote" => {
            if let Some(content) = patch.as_str().or_else(|| {
                patch["content"]
                    .as_str()
                    .filter(|_| patch.get("title").is_none())
            }) {
                let (title, detail) = content.split_once('\n').unwrap_or((content, ""));
                note["title"] = json!(title.trim());
                note["detail"] = json!(detail.trim().replace("\r\n", "\n"));
            }
            for key in ["title", "detail"] {
                if let Some(value) = patch.get(key) {
                    note[key] = json!(string(value).trim().replace("\r\n", "\n"));
                }
            }
            let title = string(&note["title"]);
            if title.is_empty() {
                return Err("备忘标题不能为空".into());
            }
            note["content"] = json!(format!("{}\n{}", title, string(&note["detail"])).trim());
            if patch.get("groupId").is_some() {
                note["groupId"] = json!(group);
            }
            if let Some(due) = patch.get("dueAt") {
                if !due.is_null() && !matches!(due.as_i64(), Some(1..=8640000000000000)) {
                    return Err("截止时间无效".into());
                }
                if &note["dueAt"] != due {
                    note["dueAt"] = due.clone();
                    note["deadlineNotifiedAt"] = Value::Null;
                }
            }
        }
        _ => return Err("不支持的备忘操作".into()),
    }
    note["updatedAt"] = json!(now);
    let saved = note.clone();
    if creating {
        notes.push(saved.clone());
    }
    Ok(saved)
}

// 与 memo-utils.js 的完整天数和 JS 安全整数范围保持一致。旧配置默认开启 7 天。
pub fn delay_window(rule: &Value) -> Result<Option<i64>, String> {
    const DAY_MS: i64 = 24 * 60 * 60 * 1000;
    if rule.is_null() {
        return Ok(Some(7 * DAY_MS));
    }
    let enabled = rule["enabled"].as_bool().ok_or("自动延期开关无效")?;
    let days = rule["days"]
        .as_i64()
        .filter(|days| (1..=9_007_199_254_740_991 / DAY_MS).contains(days))
        .ok_or("自动延期天数必须是正整数")?;
    Ok(enabled.then_some(days * DAY_MS))
}

pub struct Restore {
    started: Instant,
    previous: HashMap<String, Option<Value>>,
    restored_at: i64,
}

pub fn restore_delayed(
    data: &mut Value,
    selection: &Value,
    rule: &Value,
) -> Result<Restore, String> {
    // 打开确认框后可能已更改设置，在写入备忘的同一把锁内重新校验。
    let delay_ms = delay_window(rule)?.ok_or("自动延期已关闭")?;
    let now = chrono::Local::now().timestamp_millis();
    let targets = selection
        .as_array()
        .filter(|v| !v.is_empty())
        .ok_or("没有选中延期任务")?;
    let mut expected = HashMap::new();
    for target in targets {
        let id = string(&target["id"]);
        if id.is_empty() || expected.insert(id, target).is_some() {
            return Err("无效的延期任务".into());
        }
    }
    let mut previous = HashMap::new();
    for note in data["notes"].as_array_mut().ok_or("备忘格式错误")? {
        let id = string(&note["id"]);
        let Some(target) = expected.get(id) else {
            continue;
        };
        let updated = note["updatedAt"]
            .as_i64()
            .filter(|t| *t != 0)
            .or_else(|| note["createdAt"].as_i64());
        // 与主窗口、刘海的延期条件一致，截止时间尚未到达的任务不允许被批量移回并重置更新时间。
        if note["completed"] == true
            || note["dueAt"].as_i64().is_some_and(|due| due > now)
            || !updated.is_some_and(|t| t > 0 && t <= now - delay_ms)
            || note["updatedAt"] != target["updatedAt"]
            || note["groupId"] != target["groupId"]
            || previous
                .insert(id.to_owned(), note.get("updatedAt").cloned())
                .is_some()
        {
            return Err("任务已变化，请刷新后重试".into());
        }
        note["updatedAt"] = json!(now);
    }
    if previous.len() != expected.len() {
        return Err("部分任务已不存在，请重新选择".into());
    }
    Ok(Restore {
        started: Instant::now(),
        previous,
        restored_at: now,
    })
}

impl Restore {
    pub fn expired(&self) -> bool {
        self.started.elapsed() >= Duration::from_secs(5)
    }

    pub fn undo(&self, data: &mut Value) -> Result<(), String> {
        if self.expired() {
            return Err("撤销已过期".into());
        }
        let mut count = 0;
        for note in data["notes"].as_array_mut().ok_or("备忘格式错误")? {
            let Some(previous) = self.previous.get(string(&note["id"])) else {
                continue;
            };
            // 只恢复时间。移回后编辑或完成的任务不回退，提醒标记也不会被撤销覆盖。
            if note["completed"] == true || note["updatedAt"] != self.restored_at {
                return Err("任务已更新，无法撤销".into());
            }
            if let Some(time) = previous {
                note["updatedAt"] = time.clone();
            } else if let Some(fields) = note.as_object_mut() {
                fields.remove("updatedAt");
            }
            count += 1;
        }
        if count != self.previous.len() {
            return Err("任务已变化，无法撤销".into());
        }
        Ok(())
    }
}
