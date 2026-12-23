use super::*;
use chrono::{Local, TimeZone};

const SERVICE: &str = "generativelanguage.googleapis.com";

// 监控授权由 gcloud 管理。Key 仅用于 API 身份校验，不能替代项目 IAM 权限。
pub(super) fn read(client: &Client, a: &Account) -> Result<Reading, String> {
    if !a.key.is_empty() {
        get(client
            .get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1")
            .header("x-goog-api-key", secret(a)?))
        .map_err(|e| format!("Gemini Key 校验失败 · {e}"))?;
    }
    if a.source.is_empty() {
        return Err("Key 已验证。配置 Google Cloud 项目 ID 和只读监控权限后可查询项目用量".into());
    }
    let mut cmd =
        cli("gcloud", a).map_err(|_| "查询项目指标需要 Google Cloud CLI，请安装 gcloud 并登录")?;
    cmd.args(["auth", "print-access-token", "--quiet"]);
    if !a.login.is_empty() {
        cmd.arg(format!("--account={}", a.login));
    }
    let raw = invoke(cmd, false, "无法获取项目授权")?;
    let token = raw.trim();
    if token.is_empty() || !token.is_ascii() || token.contains(char::is_whitespace) {
        return Err("请先登录 gcloud 并检查项目权限".into());
    }
    let end = Local::now();
    let start = end
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .and_then(|d| Local.from_local_datetime(&d).earliest())
        .ok_or("本地日期无效")?;
    let endpoint = format!(
        "https://monitoring.googleapis.com/v3/projects/{}/timeSeries",
        a.source
    );
    let fetch = |metric: &str,
                 resource: &str,
                 start: chrono::DateTime<Local>|
     -> Result<Vec<Value>, String> {
        let mut filter = format!("metric.type = \"{metric}\" AND resource.type = \"{resource}\"");
        if resource != "generativelanguage.googleapis.com/Location" {
            filter.push_str(&format!(" AND resource.labels.service = \"{SERVICE}\""));
        }
        let mut params = vec![
            ("filter", filter),
            ("interval.startTime", start.to_rfc3339()),
            ("interval.endTime", end.to_rfc3339()),
            ("pageSize", "10000".into()),
        ];
        let mut output = vec![];
        for page in 0..5 {
            let v = get(client.get(&endpoint).bearer_auth(token).query(&params))?;
            if v["executionErrors"]
                .as_array()
                .is_some_and(|err| !err.is_empty())
            {
                return Err("项目监控返回了不完整的数据".into());
            }
            output.extend(v["timeSeries"].as_array().into_iter().flatten().cloned());
            let next = string(&v["nextPageToken"]);
            if next.is_empty() {
                return Ok(output);
            }
            if page > 0 {
                params.pop();
            }
            params.push(("pageToken", next.to_owned()));
        }
        Err("项目监控数据量过大，未汇总不完整的记录".into())
    };
    let mut r = Reading::default();
    let mut missing = Vec::new();
    for (metric, resource, label, unit) in [
        (
            "serviceruntime.googleapis.com/api/request_count",
            "consumed_api",
            "今日 API 请求",
            "次",
        ),
        (
            "generativelanguage.googleapis.com/generate_content_usage_output_token_count",
            "generativelanguage.googleapis.com/Location",
            "今日输出 Token",
            "Token",
        ),
    ] {
        match fetch(metric, resource, start) {
            Ok(rows) => {
                let values: Vec<_> = rows
                    .iter()
                    .flat_map(|row| row["points"].as_array().into_iter().flatten())
                    .filter_map(point)
                    .collect();
                if values.is_empty() {
                    missing.push(format!("{label} 暂无采样"))
                } else {
                    r.add(metric.into(), label.into(), values.iter().sum(), unit, None)
                }
            }
            Err(e) => missing.push(format!("{label} · {e}")),
        }
    }
    // 限额是每个维度上的最新值，不对分钟、日或不同模型的上限求和。
    match fetch(
        "serviceruntime.googleapis.com/quota/limit",
        "consumer_quota",
        end - chrono::Duration::hours(25),
    ) {
        Ok(rows) => {
            let mut seen = 0;
            for row in rows {
                let labels = &row["metric"]["labels"];
                let name = string(&labels["limit_name"]);
                let metric = nonempty(&row["resource"]["labels"], &["quota_metric"])
                    .unwrap_or_else(|| string(&labels["quota_metric"]))
                    .trim_start_matches("generativelanguage.googleapis.com/");
                if metric.is_empty() && name.is_empty() {
                    continue;
                }
                if let Some(v) = point(&row["points"][0]) {
                    let location = string(&row["resource"]["labels"]["location"]);
                    let model = string(&labels["model"]);
                    let label = format!("限额 · {metric} {name} {model} {location}");
                    r.add(label.clone(), label, v, "上限", None);
                    seen += 1;
                }
            }
            if seen == 0 {
                missing.push("限额未公开，请在 AI Studio 中查看".into())
            }
        }
        Err(e) => missing.push(format!("限额 · {e}")),
    }
    let note = missing.join("，");
    if r.metrics.is_empty() {
        return Err(note);
    }
    r.note = note;
    Ok(r)
}
fn point(p: &Value) -> Option<f64> {
    number(&p["value"]["int64Value"]).or_else(|| number(&p["value"]["doubleValue"]))
}
