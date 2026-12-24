(() => {
  "use strict";
  const api = window.toolbox.quota;
  const providers = {
    codex: "Codex",
    agy: "Antigravity",
    gemini: "Gemini API",
    opencode: "OpenCode",
    deepseek: "DeepSeek",
  };
  const info = {
    codex:
      "通过已登录的 Codex CLI 查询 ChatGPT 额度。默认使用当前登录，其他账户需指定各自已登录的 CODEX_HOME 目录。",
    agy: "需要官方 agy 1.5.22 或更新版本并以订阅账户登录。其他账户可指定已配置的独立 HOME 目录。按官方模型组和窗口展示。",
    gemini:
      "Google AI Studio 的限额按项目计算。查询项目指标需要安装 gcloud、完成登录并具有 Cloud Monitoring 只读权限。Key 可选，只用于校验模型访问权限。请确保项目与 Key 对应。",
    opencode:
      "此处跟踪 Google AI Ultra 第三方工具共享月额度，与 Antigravity 单独计算。暂未核实本应用可用的官方读取接口，请在 OpenCode 内查看。不会使用其他订阅数据估算。",
    deepseek:
      "使用 DeepSeek 官方余额接口。各币种独立展示，提醒只看总可用余额和服务端可用状态。",
  };
  const instructions = {
    codex: "先在 Codex CLI 中登录 ChatGPT，再连接当前账户。",
    agy: "使用官方 Antigravity CLI 查询模型组的剩余比例、次数与重置时间。",
    gemini: "按 Google Cloud 项目查看请求量、输出 Token 和已公开的限额。",
    deepseek: "查看充值、赠送和总余额。Key 仅存储在 macOS 钥匙串中。",
    opencode: info.opencode,
  };
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const logo = (p, sz = "") =>
    '<span class="mark ' +
    sz +
    '" data-p="' +
    Object.keys(providers).indexOf(p) +
    '"><img alt="" src="./quota/' +
    p +
    '.svg"></span>';
  const icon = (i) => '<i class="i ' + i + '" aria-hidden="true"></i>';
  const button = (act, text, cls = "", title = "", attr = "") =>
    '<button type="button" data-action="' +
    esc(act) +
    '" class="' +
    cls +
    '" ' +
    (title
      ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"'
      : "") +
    " " +
    attr +
    ">" +
    text +
    "</button>";
  const ib = (a, i, t, disabled = false) =>
    button(a, icon(i), "sq", t, disabled ? "disabled" : "");
  const group = (opts, val, action) =>
    '<div class="group">' +
    opts
      .map(([k, label]) =>
        button(
          action + ":" + k,
          label,
          val == k ? "on" : "",
          "",
          'aria-pressed="' + (val == k) + '"',
        ),
      )
      .join("") +
    "</div>";
  const badge = (s, cls = "") =>
    '<span class="badge ' + cls + '">' + s + "</span>";
  const dt = (t) =>
    new Date(t).toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const clock = (t) =>
    new Date(t).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const pretty = (v, n = 1) =>
    Number(v).toLocaleString("zh-CN", { maximumFractionDigits: n });
  // 服务端给出的是绝对时间。按系统时区显示，跨年时补齐年份。
  function resetLabel(t, now = new Date(), period = "") {
    const d = new Date(t);
    const pad = (n) => String(n).padStart(2, "0");
    const date = pad(d.getMonth() + 1) + "/" + pad(d.getDate());
    const time = pad(d.getHours()) + ":" + pad(d.getMinutes());
    const left = t - now.getTime();
    if (period && left <= 0) return "待刷新";
    if (period === "weekly")
      return date + " 周" + "日一二三四五六"[d.getDay()] + " " + time + " 重置";
    if (period === "5h") {
      const tomorrow = new Date(now);
      tomorrow.setDate(now.getDate() + 1);
      const day =
        d.toDateString() === now.toDateString()
          ? "今天"
          : d.toDateString() === tomorrow.toDateString()
            ? "明天"
            : date;
      const minutes = Math.ceil(left / 60000);
      const remaining =
        minutes < 60
          ? minutes + "m"
          : Math.floor(minutes / 60) + "h" + pad(minutes % 60) + "m";
      return day + " " + time + " 重置 · 剩余 " + remaining;
    }
    const year =
      d.getFullYear() === now.getFullYear() ? "" : d.getFullYear() + "/";
    return year + date + " " + time + (left <= 0 ? " 待刷新" : " 重置");
  }
  function resetTime(t, period = "") {
    if (
      !Number.isFinite(t) ||
      t <= 0 ||
      !Number.isFinite(new Date(t).getTime())
    )
      return "";
    return (
      '<time data-reset="' +
      t +
      '" data-period="' +
      period +
      '" datetime="' +
      new Date(t).toISOString() +
      '">' +
      resetLabel(t, new Date(), period) +
      "</time>"
    );
  }
  function updateResetTimes(scope) {
    const now = new Date();
    scope.querySelectorAll("[data-reset]").forEach((el) => {
      const label = resetLabel(
        Number(el.dataset.reset),
        now,
        el.dataset.period,
      );
      if (el.textContent === label) return;
      el.textContent = label;
      const row = el.closest(".q-compare");
      if (row) {
        row.title = row.dataset.summary + label + " · 查看详情";
        row.setAttribute("aria-label", row.title);
      }
    });
  }
  function format(m, short = false) {
    if (!m) return "—";
    let n = m.value;
    if (m.unit === "%") return pretty(n) + "%";
    if (["CNY", "USD"].includes(m.unit))
      return (m.unit === "CNY" ? "¥" : "$") + n.toFixed(2);
    if (short && n >= 10000)
      return pretty(n / 10000) + "万" + (m.unit === "次" ? "次" : "");
    return pretty(n, 2) + (m.unit === "上限" ? "" : " " + esc(m.unit));
  }
  const metrics = (a) => a.reading?.metrics || [];
  const primary = (a) => metrics(a)[0];
  const alertable = (m) =>
    m.unit === "%" || m.unit === "次剩余" || m.id.endsWith(":total_balance");
  const low = (a, m) =>
    !m.cached &&
    alertable(m) &&
    (a.reading.exhausted || m.value <= a.threshold);
  const stale = (a) => !!a.error || !!a.reading?.note;
  const risk = (a) =>
    a.enabled && !a.error && metrics(a).some((m) => low(a, m));
  const unavailable = (a) => a.provider === "opencode";
  function shortVal(a) {
    if (!a.enabled) return "已停用";
    const groups = modelGroups(a);
    if (groups.length) return stale(a) ? "缓存" : rowSummary(groups);
    if (primary(a)) return format(primary(a), true);
    if (a.busy) return "查询中";
    if (unavailable(a)) return "不可用";
    return a.error ? "失败" : "未连接";
  }
  const meter = (a, m) =>
    m?.unit === "%"
      ? '<meter aria-label="剩余百分比" min="0" max="100" value="' +
        m.value +
        '" class="' +
        (low(a, m) ? "low" : "") +
        '"></meter>'
      : "";
  const periodsAgy = ["5h", "weekly"];
  const periodName = (key) =>
    key === "5h" ? "5 小时额度" : key === "weekly" ? "周额度" : key;
  // 升级后首次刷新前也能显示旧快照，不改历史使用的额度 ID。
  function legacySlot(m) {
    const [group, label] = m.label.split(" · ");
    const raw = m.id.split(":").at(-1);
    const period = periodsAgy.includes(raw)
      ? raw
      : /five hour|5\s*小时/i.test(label || m.label)
        ? "5h"
        : /weekly|周/i.test(label || m.label)
          ? "weekly"
          : label || m.label;
    const name = group
      .replace(/^Claude (?:and|&) GPT models$/i, "Claude / GPT")
      .replace(/ Models$/i, "")
      .replace(/\s*组$/, "");
    return { group: name || group, period, id: m.id };
  }
  function modelGroups(a) {
    if (a.provider !== "agy") return [];
    const readings = new Map(metrics(a).map((m) => [m.id, m]));
    const slots = a.reading?.slots?.length
      ? a.reading.slots
      : metrics(a).map(legacySlot);
    const groups = new Map();
    for (const slot of slots) {
      const { group, period, id, disabled } = slot;
      if (!groups.has(group)) groups.set(group, { name: group, items: [] });
      const row = groups.get(group);
      if (row.items.some((it) => it.id === id)) continue;
      const item = {
        id,
        period,
        disabled,
        m: disabled ? null : readings.get(id),
      };
      row.items.push(item);
      if (periodsAgy.includes(period) && (!row[period] || !row[period].m))
        row[period] = item;
    }
    return [...groups.values()];
  }
  const modelUsable = (row) =>
    row.items.some((it) => it.m) &&
    !row.items.some((it) => it.disabled || it.m?.value === 0);
  const slotStatus = (row, it, fallback = "暂不可用") =>
    it?.disabled
      ? it.period === "5h" && row.weekly?.m?.value === 0
        ? "周额度已耗尽"
        : fallback
      : "未提供";
  const slotTime = (row, it) =>
    !it?.m ? slotStatus(row, it) : resetTime(it.m.reset) || "暂无重置时间";
  const slotTone = (a, it) =>
    !it?.m ? "dim" : low(a, it.m) ? "gold" : it.period === "5h" ? "v" : "green";
  function rowSummary(groups) {
    const available = groups.filter(modelUsable).length;
    return available + "/" + groups.length + " 组可用";
  }
  function groupLabel(row, it) {
    return row.name + " · " + periodName(it.period);
  }
  function metricName(a, m) {
    for (const row of modelGroups(a)) {
      const it = row.items.find((item) => item.m === m);
      if (it) return groupLabel(row, it);
    }
    return m.label;
  }
  function slotValue(a, row, it, compact = false) {
    const value = it?.m
      ? format(it.m, true)
      : it?.disabled
        ? "暂不可用"
        : "未提供";
    const tip = it?.m ? resetTimeText(it.m.reset) : slotStatus(row, it);
    return (
      '<span class="slot-value ' +
      slotTone(a, it) +
      '" title="' +
      esc(tip) +
      '">' +
      value +
      (compact && it?.m ? meter(a, it.m) : "") +
      "</span>"
    );
  }
  const resetTimeText = (t) =>
    Number.isFinite(t) ? resetLabel(t) : "暂无重置时间";
  let data = {
      accounts: [],
      settings: { order: Object.keys(providers), hidden: [], picks: {} },
    },
    seq = 0;
  const byId = (id) => data.accounts.find((a) => a.id === id);
  const call = (act, v) => api.invoke(act, v);
  async function load() {
    const request = ++seq;
    try {
      let value = await call("list");
      if (seq !== request) return;
      data = value;
    } catch (e) {
      if (seq !== request) return;
      data.error = e.message;
    }
    render();
  }
  const calendar = document.querySelector(".notch-calendar");
  let render;
  if (calendar) {
    // 保留原日历节点、日期筛选和右侧待办。额度事件只替换左栏快照。
    calendar.insertAdjacentHTML(
      "afterbegin",
      '<div class="q-switch">' +
        button("date", "日历") +
        button("quota", "AI 额度") +
        button("refresh", "<i></i>", "q-refresh", "刷新额度") +
        "</div>",
    );
    calendar.insertAdjacentHTML("beforeend", '<div id="qRows"></div>');
    const rows = document.querySelector("#qRows"),
      switcher = calendar.querySelector(".q-switch");
    const content = document.getElementById("notchContent");
    const side = document.createElement("section");
    side.className = "q-side";
    side.setAttribute("aria-label", "AI 额度");
    side.hidden = true;
    content.append(side);
    let expanded = false, available = false;
    const periodKey = "notch.quota.period";
    let period = localStorage.getItem(periodKey) === "weekly" ? "weekly" : "5h";
    let detailId = "",
      selectedModel = "",
      showOther = false;
    const compactName = (name) => name.replace("Claude / GPT", "Claude/GPT");
    const mark = (a) =>
      '<img alt="" width="17" height="17" src="./quota/' +
      a.provider +
      '.svg">';
    const back = (text) =>
      button("back", "<i></i>" + text, "q-back", "返回额度列表");
    const cached = (a) =>
      stale(a) && a.updated ? "缓存 " + clock(a.updated) : "";

    // Codex 主窗口不一定是 5 小时。按官方时长匹配，同一行的两个周期必须属于同一额度池。
    function codexRow(a) {
      const entries = metrics(a);
      const pool = entries[0]?.id.replace(/:(primary|secondary):\d+$/, "");
      const row = { name: providers.codex };
      for (const m of entries) {
        const match = /^(.*):(primary|secondary):(\d+)$/.exec(m.id);
        if (!match || match[1] !== pool) continue;
        const key = { 300: "5h", 10080: "weekly" }[match[3]];
        if (key && !row[key]) row[key] = { period: key, m };
      }
      return row;
    }
    function modelRows(a) {
      if (a.provider === "codex") return [codexRow(a)];
      if (a.provider !== "agy") return [];
      const groups = modelGroups(a);
      if (!groups.length) return [{ name: providers.agy }];
      // 仅处理刘海的列表和详情。共享组排在其他模型之后，不影响主窗口、采样与提醒。
      const isClaude = (row) =>
        /^Claude(?:\s*\/\s*GPT| Code)?$/i.test(row.name);
      return groups
        .filter((row) => !data.settings.hideNotchClaude || !isClaude(row))
        .sort((a, b) => Number(isClaude(a)) - Number(isClaude(b)));
    }
    function noReading(a, row, k) {
      if (!metrics(a).length && !a.reading?.slots?.length) {
        if (a.busy) return "查询中…";
        return a.error ? "查询失败" : "暂无数据";
      }
      if (row[k]?.disabled) return slotStatus(row, row[k], "此周期已暂停");
      if (a.provider === "codex" && metrics(a).length === 1) {
        if (row.weekly) return "仅提供周额度";
        if (row["5h"]) return "仅提供 5 小时额度";
      }
      return "未提供此周期";
    }
    const readingText = (slot) =>
      slot?.m ? format(slot.m, true) : slot?.disabled ? "不可用" : "未提供";
    function compareRow(a, row, i) {
      const slot = row[period],
        m = slot?.m;
      const value = readingText(slot);
      const hint = !m ? noReading(a, row, period) : "";
      const cache = cached(a);
      const summary =
        [a.name, row.name, periodName(period), value, cache, hint]
          .filter(Boolean)
          .join(" · ") + " · ";
      const time = resetTime(m?.reset, period);
      const label = time
        ? resetLabel(m.reset, new Date(), period)
        : "暂无重置时间";
      return button(
        "detail:" + a.id + ":" + i,
        '<span class="q-line">' +
          mark(a) +
          "<b>" +
          esc(compactName(row.name)) +
          "</b>" +
          (cache ? '<span class="gold">缓存</span>' : "") +
          '<strong class="' +
          slotTone(a, slot) +
          '">' +
          value +
          "</strong></span>" +
          meter(a, m) +
          "<small>" +
          (hint ? esc(hint) + " · " : "") +
          (time || label) +
          "</small>",
        "q-compare" + (cache ? " stale" : ""),
        summary + label + " · 查看详情",
        'data-summary="' + esc(summary) + '"',
      );
    }
    function otherRow(a) {
      const text =
        cached(a) ||
        (a.busy
          ? "刷新中…"
          : unavailable(a)
            ? "第三方月额度"
            : a.error
              ? "查询失败"
              : primary(a)?.label);
      return button(
        "open:" + a.id,
        '<span class="q-line">' +
          mark(a) +
          "<b>" +
          providers[a.provider] +
          "</b><strong>" +
          shortVal(a) +
          "</strong></span>" +
          (text ? "<small>" + esc(text) + "</small>" : ""),
        "q-other" + (stale(a) ? " stale" : risk(a) ? " low" : ""),
        a.name + " · " + (a.error || text || "查看账户"),
      );
    }
    function details(a, groups) {
      const row = groups.find((r) => r.name === selectedModel) || groups[0];
      selectedModel = row.name;
      const tabs =
        groups.length > 1
          ? group(
              groups.map((r, i) => [i, esc(compactName(r.name))]),
              groups.indexOf(row),
              "switchModel",
            )
          : "";
      const values = periodsAgy
        .map((k) => {
          const slot = row[k],
            m = slot?.m;
          const value = readingText(slot);
          return (
            '<div class="q-detail"><span class="q-line">' +
            (k === "5h" ? "5 小时" : "周额度") +
            '<strong class="' +
            slotTone(a, slot) +
            '">' +
            value +
            "</strong></span>" +
            meter(a, m) +
            "<small>" +
            (m ? slotTime(row, slot) : noReading(a, row, k)) +
            "</small></div>"
          );
        })
        .join("");
      return (
        '<div class="q-head">' +
        back(providers[a.provider]) +
        button("open:" + a.id, "主窗口", "q-open", "在主窗口查看 " + a.name) +
        "</div>" +
        (tabs || (a.provider === "agy" ? "<b>" + esc(row.name) + "</b>" : "")) +
        (cached(a)
          ? '<small class="gold">更新异常 · ' + cached(a) + "</small>"
          : "") +
        values
      );
    }
    function overview(list) {
      const compare = [],
        other = [];

      for (const a of list) {
        const groups = modelRows(a);
        if (!groups.length) {
          // 只有共享组且被隐藏时，不能再通过其他平台摘要泄露该组的读数。
          if (a.provider !== "agy") other.push(a);
          continue;
        }
        if (a.id === detailId) return details(a, groups);
        groups.forEach((row, i) => compare.push(compareRow(a, row, i)));
      }
      detailId = "";
      if (!compare.length || other.length < 2) showOther = false;
      if (!compare.length && !other.length)
        return button("open", "管理展示账户", "q-empty");
      if (!compare.length || showOther)
        return (
          (showOther ? back("其他平台") : "") + other.map(otherRow).join("")
        );
      let footer = "";
      if (other.length === 1) {
        const a = other[0];
        footer = button(
          "open:" + a.id,
          mark(a) +
            "<b>" +
            providers[a.provider] +
            "</b><small>" +
            (cached(a) || shortVal(a)) +
            "</small>",
          "q-line q-foot",
          a.name + " · " + (a.error || "查看账户"),
        );
      } else if (other.length)
        footer = button(
          "more",
          "其他 " + other.length + " 个平台 <i></i>",
          "q-foot",
        );
      return (
        group(
          [
            ["5h", "5 小时"],
            ["weekly", "周额度"],
          ],
          period,
          "window",
        ) +
        '<div class="q-list">' +
        compare.join("") +
        "</div>" +
        footer
      );
    }
    function mode(visible) {
      calendar.classList.toggle("quota-active", visible && side.hidden);
      rows.hidden = !visible;
      for (const b of switcher.querySelectorAll("button:not(.q-refresh)"))
        b.setAttribute(
          "aria-pressed",
          String((b.dataset.action === "quota") === visible),
        );
      switcher.lastElementChild.hidden = !visible;
    }
    render = () => {
      const s = data.settings;
      const list = s.order
        .filter((p) => !s.hidden.includes(p))
        .map((p) => {
          let all = data.accounts.filter((a) => a.provider === p && a.enabled);
          return all.find((a) => a.id === s.picks[p]) || all[0];
        })
        .filter(Boolean);
      switcher.lastElementChild.disabled = data.busy || !list.length;
      switcher.lastElementChild.setAttribute("aria-busy", String(!!data.busy));
      const active = rows.contains(document.activeElement)
        ? document.activeElement.dataset.action
        : null;
      const scroll = rows.querySelector(".q-list")?.scrollTop || 0;
      rows.innerHTML = data.error
        ? button("open", "缓存不可用，查看详情", "q-empty")
        : overview(list);
      const body = rows.querySelector(".q-list");
      if (body) body.scrollTop = scroll;
      const tabs = rows.querySelector(".group");
      if (tabs && tabs.scrollWidth > tabs.clientWidth)
        tabs
          .querySelector(".on")
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (active) {
        const next = Array.from(rows.querySelectorAll("button")).find(
          (b) => b.dataset.action === active,
        );
        (
          next ||
          rows.querySelector(".q-back,.on") ||
          rows.querySelector("button")
        )?.focus({ preventScroll: true });
      }
    };
    content.addEventListener("click", async (e) => {
      if (!available || !e.target.closest(".q-switch,#qRows")) return;
      const act = e.target.closest("[data-action]")?.dataset.action;
      if (!act) return;
      const [kind, id, index] = act.split(":");
      try {
        if (kind === "open") return await call("open", id || null);
        if (kind === "refresh") return await call("refresh");
        if (kind === "date" || kind === "quota") {
          mode(kind === "quota");
          if (kind === "quota") updateResetTimes(rows);
          await api.setPanel(kind === "quota");
          return;
        }
        if (kind === "window") {
          period = id;
          localStorage.setItem(periodKey, id);
        } else if (kind === "more") showOther = true;
        else if (kind === "back") {
          detailId = "";
          showOther = false;
        } else if (kind === "detail" || kind === "switchModel") {
          const a = byId(kind === "detail" ? id : detailId);
          if (!a) return;
          detailId = a.id;
          selectedModel = modelRows(a)[+(index ?? id)]?.name || "";
        } else return;
        render();
      } catch {
        rows.innerHTML = button("open", "操作失败，查看详情", "q-empty");
      }
    });
    mode(false);
    window.toolbox.notch.onState((s) => {
      expanded = s.expanded;
      if (!expanded) {
        detailId = "";
        showOther = false;
        return;
      }
      available = s.quotaEnabled !== false;
      // 停用备忘后，日历和额度可并排显示，不覆盖用户记忆的左栏页签。
      const paired = s.memoEnabled === false && available;
      side.hidden = !paired;
      switcher.querySelector('[data-action="quota"]').inert = paired;
      switcher.hidden = !available;
      if (paired) side.append(switcher, rows);
      else if (side.contains(rows)) {
        calendar.prepend(switcher);
        calendar.append(rows);
      }
      mode(available && (paired || !!s.quota));
      if (available) {
        render();
        load();
      }
    });
    api.on("changed", () => { if (expanded && available) load(); });
    setInterval(() => {
      if (expanded && !rows.hidden) {
        updateResetTimes(rows);
      }
    }, 1000);
    return;
  }
  const host = document.createElement("section");
  host.id = "quotaModule";
  host.className = "module";
  host.setAttribute("aria-label", "AI 额度管理");
  document.querySelector(".app-main").append(host);
  document
    .querySelector('[data-module="memo"]')
    .insertAdjacentHTML(
      "afterend",
      '<button id="quotaNav" class="nav-button" data-module="quota" title="AI 额度管理" aria-label="AI 额度管理"><i class="nav-icon"></i><span class="nav-label">AI 额度管理</span></button>',
    );
  document
    .querySelector('[data-settings-pane="shortcuts"]')
    .insertAdjacentHTML(
      "beforeend",
      '<section class="settings-card panel"><label class="field"><span>展开 / 收起刘海 AI 额度</span><input id="quotaShortcut" class="shortcut-input" type="text" readonly autocomplete="off"></label><div class="inline-actions"><button id="saveQuotaShortcut" class="primary" type="button">保存快捷键</button></div><small id="quotaShortcutHint" class="setting-help"></small></section>',
    );
  const shortcut = document.querySelector("#quotaShortcut");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<link rel="stylesheet" href="./quota/panel.css"><div class="main col"></div><dialog aria-labelledby="qTitle"></dialog>';
  const $ = (s) => root.querySelector(s),
    $$ = (s) => [...root.querySelectorAll(s)],
    modal = $("dialog"),
    main = $(".main");
  let helpers,
    shown = false,
    view = localStorage.getItem("quotaView") === "C" ? "C" : "B",
    selected = "",
    metricId = "",
    period = 7,
    history = {},
    historySeq = 0,
    acting = false;
  function select(id) {
    selected = id;
    const pane = $(".details,.overview");
    if (pane) pane.scrollTop = 0;
    metricId = "";
    setView("B");
    $(".account.active")?.scrollIntoView({ block: "nearest" });
  }
  function setView(v) {
    view = v;
    localStorage.setItem("quotaView", v);
    render();
  }
  function report(e) {
    let msg = e.message || String(e);
    if (modal.open) $(".error").textContent = msg;
    else helpers?.setToast(msg, true);
  }
  window.aiQuota = {
    shortcut,
    activate(on) {
      if (on === shown) return;
      shown = on;
      host.classList.toggle("is-active", on);
      if (on) load();
      else {
        cancelAttempt();
        modal.close();
      }
    },
    bind(h) {
      helpers = h;
      document.querySelector("#saveQuotaShortcut").onclick = () =>
        h.saveShortcuts().then(load).catch(report);
      api.on("open", (id) => {
        if (!h.enabled()) return;
        if (id) select(id);
        h.open();
        load();
      });
      api.on("error", (msg) => report(msg));
      api.on("changed", () => { if (shown && h.enabled()) load(); });
    },
  };
  const periods = () =>
    group(
      [
        [1, "今日"],
        [7, "近 7 天"],
        [30, "近 30 天"],
      ],
      period,
      "period",
    );
  function stateBadge(a) {
    if (!a.enabled) return badge("停用");
    if (a.busy) return badge("刷新中");
    if (unavailable(a)) return badge("暂不可读");
    if (a.error) return badge("更新失败", "red");
    if (a.reading?.note) return badge("部分可用", "gold");
    const groups = modelGroups(a);
    if (groups.some((g) => !modelUsable(g)))
      return badge(
        groups.some(modelUsable) ? "部分受限" : "暂无可用组",
        "gold",
      );
    return risk(a)
      ? badge("偏低", "gold")
      : badge(primary(a) ? "正常" : "待刷新", "green");
  }
  const label = (a) =>
    '<span class="grow"><b class="clip">' +
    providers[a.provider] +
    '</b><small class="clip">' +
    esc(a.name) +
    "</small></span>";
  const acctLine = (a) => logo(a.provider) + label(a);
  function current() {
    return byId(selected);
  }
  function list() {
    return (
      '<aside class="accounts col"><div class="section split"><h3>账户 <small>' +
      data.accounts.length +
      "</small></h3>" +
      ib("add", "plus", "添加平台") +
      '</div><div class="scroll grow">' +
      data.accounts
        .map((a) =>
          button(
            "select:" + a.id,
            acctLine(a) +
              '<em class="' +
              (stale(a) ? "red" : risk(a) ? "gold" : "dim") +
              '">' +
              shortVal(a) +
              "</em>",
            "account " + (a.id === selected ? "active" : ""),
            a.name + (a.error ? " · " + a.error : ""),
          ),
        )
        .join("") +
      '</div><div class="bottom">' +
      button("manage", icon("user-cog") + "管理账户", "edge") +
      "</div></aside>"
    );
  }
  const lookup = (a, m) => (m?.id && history[a.id]?.[m.id]) || [];
  const bodyTitle = (a) =>
    a.provider === "gemini"
      ? "项目用量"
      : a.provider === "deepseek"
        ? "余额明细"
        : a.provider === "agy"
          ? "剩余额度"
          : "额度概览";
  const color = (a, m, i) =>
    low(a, m) ? "var(--warn)" : i % 2 ? "var(--cool)" : "var(--violet)";
  function metricBox(a, m, i, selectedMetric) {
    const reset = resetTime(m.reset);
    const time = reset
      ? '<div class="line">' + icon("clock") + reset + "</div>"
      : "";
    return button(
      "metric:" + i,
      '<div class="split"><b>' +
        esc(m.label) +
        "</b>" +
        (m.cached
          ? badge("缓存")
          : low(a, m)
            ? badge("偏低", "gold")
            : icon(selectedMetric ? "circle-check" : "chevron-right", "")) +
        '</div><div class="num"><span class="' +
        (low(a, m) ? "gold" : i % 2 ? "green" : "v") +
        '">' +
        format(m) +
        "</span>" +
        (m.unit === "%" ? "<small>剩余</small>" : "") +
        "</div>" +
        meter(a, m) +
        time +
        (m.cached ? "<small>上次成功 " + dt(m.cached) + "</small>" : ""),
      "metric " + (selectedMetric ? "active" : ""),
      m.label,
      'aria-pressed="' + selectedMetric + '"',
    );
  }

  // 当日按小时、跨日按当地日期保留末次快照。缺测点断线，不跨缺口推算消耗。
  function chart(a, m, mini = false) {
    if (!m || m.unit === "上限")
      return (
        '<div class="blank">' +
        (m ? "限额不参与消耗统计" : "暂无历史数据") +
        "</div>"
      );
    const today = new Date(),
      first = new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate() - period + 1,
      );
    const bins = new Map();
    for (let [time, n] of lookup(a, m)) {
      if (time < first.getTime()) continue;
      const d = new Date(time),
        k =
          period === 1
            ? d.getHours()
            : Math.round(
                (new Date(d.getFullYear(), d.getMonth(), d.getDate()) - first) /
                  86400000,
              );
      bins.set(k, [time, m.unit === "%" ? 100 - n : n]);
    }
    const amount = period === 1 ? Math.max(today.getHours() + 1, 2) : period;
    if (bins.size < 2) {
      return (
        '<div class="blank">' +
        (bins.size ? "已记录 1 个时间段，等待后续采样" : "此时段暂无采样") +
        "</div>"
      );
    }
    const w = mini ? 228 : 528,
      h = mini ? 44 : 154,
      l = mini ? 3 : 49,
      r = w - 8,
      b = h - (mini ? 4 : 21),
      t = 7,
      max =
        m.unit === "%"
          ? 100
          : Math.max(1, ...Array.from(bins.values(), (q) => q[1])) * 1.08;
    const col = color(a, m, metrics(a).indexOf(m)),
      uid = "g" + a.id,
      unit = m.unit === "%" ? "%" : m.unit;
    let marks = "",
      points = "",
      paths = "",
      labels = [];
    if (!mini)
      for (let i = 0; i <= 4; i++) {
        const y = t + ((b - t) * i) / 4,
          val = (max * (4 - i)) / 4;
        marks +=
          '<text x="0" y="' +
          (y + 3) +
          '">' +
          (val >= 10000 ? pretty(val / 10000) + "万" : pretty(val)) +
          (unit === "%" ? "%" : "") +
          '</text><path d="M' +
          l +
          " " +
          y +
          "H" +
          r +
          '" stroke="var(--line)" stroke-dasharray="3 4"/>';
      }
    let seg = [];
    for (let i = 0; i < amount; i++) {
      const x = l + (i * (r - l)) / (amount - 1),
        sample = bins.get(i),
        d = new Date(first);
      d.setDate(first.getDate() + i);
      if (
        !mini &&
        (i === 0 ||
          i === amount - 1 ||
          (i % Math.ceil(amount / 7) === 0 && i < amount - 2))
      )
        marks +=
          '<text y="' +
          (h - 3) +
          '" x="' +
          x +
          '" text-anchor="' +
          (i === amount - 1 ? "end" : "middle") +
          '">' +
          (period === 1 ? i + "时" : d.getMonth() + 1 + "/" + d.getDate()) +
          "</text>";
      if (sample) {
        const [time, n] = sample,
          y = b - (n / max) * (b - t);
        const title = dt(time) + " · " + pretty(n, 2) + " " + unit;
        labels.push(title);
        points +=
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          (mini ? 1.7 : 3.6) +
          '" fill="' +
          col +
          '"><title>' +
          esc(title) +
          "</title></circle>";
        seg.push([x, y]);
      }
      if (seg.length && (!sample || i === amount - 1)) {
        const line = "M" + seg.map((p) => p.join(",")).join("L");
        paths +=
          '<path d="' +
          line +
          " V" +
          b +
          " H" +
          seg[0][0] +
          ' Z" fill="url(#' +
          uid +
          ')"/><path d="' +
          line +
          '" stroke="' +
          col +
          '" stroke-width="2" fill="none" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
        seg = [];
      }
    }
    const svg =
      '<svg viewBox="0 0 ' +
      w +
      " " +
      h +
      '" preserveAspectRatio="none" role="img" aria-label="' +
      esc(labels.join("，")) +
      '" class="' +
      (mini ? "spark" : "plot") +
      '"><defs><linearGradient id="' +
      uid +
      '" x1="0" x2="0" y1="0" y2="1"><stop stop-color="' +
      col +
      '" stop-opacity=".23"/><stop offset="100%" stop-color="' +
      col +
      '" stop-opacity=".01"/></linearGradient></defs>' +
      marks +
      paths +
      points +
      "</svg>";
    return mini
      ? svg
      : '<div class="app-chart" tabindex="0">' +
          svg +
          "<output>" +
          esc(labels.at(-1)) +
          "</output></div>";
  }
  function groupTable(a, groups, current) {
    function cell(row, k) {
      const it = row[k],
        m = it?.m;
      if (!m)
        return (
          '<div class="slot muted-slot"><b>' +
          (it?.disabled ? "暂不可用" : "未提供") +
          "</b><small>" +
          (it?.disabled
            ? slotStatus(row, it, "此周期已暂停")
            : "暂无额度数据") +
          "</small></div>"
        );
      const selected = m === current;
      return button(
        "metric:" + metrics(a).indexOf(m),
        '<span class="split">' +
          slotValue(a, row, it) +
          (selected
            ? icon("circle-check")
            : low(a, m)
              ? badge("偏低", "gold")
              : "") +
          "</span>" +
          meter(a, m) +
          "<small>" +
          icon("clock") +
          slotTime(row, it) +
          "</small>",
        "slot" + (selected ? " active" : ""),
        groupLabel(row, it) +
          " · " +
          format(m, true) +
          " · " +
          resetTimeText(m.reset),
        'aria-pressed="' + selected + '"',
      );
    }
    const extras = new Set();
    const rows = groups
      .map((row) => {
        for (const it of row.items)
          if (it.m && row[it.period] !== it) extras.add(it.m);
        return (
          '<tr><th scope="row">' +
          esc(row.name) +
          "</th>" +
          periodsAgy.map((k) => "<td>" + cell(row, k) + "</td>").join("") +
          "</tr>"
        );
      })
      .join("");
    return (
      '<table class="agy-table" aria-label="模型组剩余额度"><thead><tr><th>模型组</th><th>5 小时额度</th><th>周额度</th></tr></thead><tbody>' +
      rows +
      "</tbody></table>" +
      (extras.size
        ? '<div class="metric-grid">' +
          [...extras]
            .map((it) =>
              metricBox(a, it, metrics(a).indexOf(it), it === current),
            )
            .join("") +
          "</div>"
        : "")
    );
  }
  function groupCard(a, groups) {
    const m = groups.find(modelUsable)?.weekly?.m || primary(a);
    const matrix = groups
      .map(
        (row) =>
          '<span class="clip" title="' +
          esc(row.name) +
          '">' +
          esc(row.name.replace("Claude / GPT", "Claude/GPT")) +
          "</span>" +
          periodsAgy.map((k) => slotValue(a, row, row[k], true)).join(""),
      )
      .join("");
    return button(
      "select:" + a.id,
      '<span class="line">' +
        acctLine(a) +
        stateBadge(a) +
        "</span>" +
        '<span class="agy-summary"><small>模型组</small><small>5 小时</small><small>周额度</small>' +
        matrix +
        "</span>" +
        (m ? chart(a, m, true) : '<span class="blank">暂无可用额度</span>') +
        '<span class="split end"><small>' +
        (m ? esc(metricName(a, m)) : "") +
        "</small><small>" +
        (stale(a)
          ? "缓存 " + clock(a.updated)
          : m
            ? resetTime(m.reset) || "暂无重置时间"
            : "") +
        "</small></span>",
      "card agy-card" + (risk(a) ? " risk" : ""),
    );
  }
  function detail(a) {
    const title =
      '<div class="split detail-header"><div class="line grow">' +
      logo(a.provider, "big") +
      '<div class="grow"><div class="line"><h2>' +
      providers[a.provider] +
      "</h2>" +
      stateBadge(a) +
      '</div><small class="clip">' +
      esc(a.name) +
      "</small></div></div>" +
      button("edit:" + a.id, icon("pencil") + "编辑账户", "edge") +
      "</div>";
    const note = a.error || a.reading?.note;
    const message = note
      ? '<div class="message">' +
        esc(note) +
        (a.updated && a.error ? " · 已保留 " + dt(a.updated) + " 的缓存" : "") +
        "</div>"
      : "";
    const groups = modelGroups(a);
    if (!a.enabled || (!primary(a) && !groups.length)) {
      return (
        title +
        message +
        '<div class="empty-actions"><h2>' +
        (!a.enabled
          ? "已停用"
          : unavailable(a)
            ? "第三方月额度"
            : a.busy
              ? "正在查询…"
              : "暂时没有可用数据") +
        '</h2><p class="note">' +
        esc(
          a.enabled
            ? instructions[a.provider]
            : "重新启用后会继续刷新，之前的记录保留在本机。",
        ) +
        "</p>" +
        (!a.enabled
          ? button("enable:" + a.id, "启用账户", "primary")
          : a.busy || unavailable(a)
            ? ""
            : button("refresh:" + a.id, "重新查询", "primary") +
              (a.error && guideText[a.provider]
                ? button("repair:" + a.id, "连接指引", "v")
                : "")) +
        "</div>"
      );
    }
    const arr = metrics(a),
      m = arr.find((m) => m.id === metricId) || arr[0];
    const matrix = groups.length
      ? groupTable(a, groups, m)
      : '<div class="metric-grid">' +
        arr.map((it, i) => metricBox(a, it, i, it === m)).join("") +
        "</div>";
    if (!m)
      return (
        title +
        message +
        matrix +
        '<p class="note">暂无可用额度，更新于 ' +
        dt(a.updated) +
        "</p>"
      );
    return (
      title +
      message +
      '<div class="split"><h3>' +
      bodyTitle(a) +
      "</h3><small>更新于 " +
      dt(a.updated) +
      "</small></div>" +
      matrix +
      '<div class="trend-head split"><h3>' +
      (a.provider === "deepseek" ? "余额趋势" : "用量趋势") +
      "</h3>" +
      periods() +
      '</div><div class="line small"><i class="point v"></i>' +
      esc(metricName(a, m)) +
      (m.unit === "%" ? " · 已用比例" : "") +
      "</div>" +
      chart(a, m) +
      '<div class="infofoot">' +
      icon("info-circle") +
      {
        codex: "按官方窗口显示。图中为每个时段最后记录的已用比例。",
        agy: "相同额度标识与周期只记录一次。",
        gemini: "按项目统计，今日用量从本地零点起算，监控数据可能延迟。",
        deepseek: "余额快照包含充值与赠送变动，不等于账单。",
      }[a.provider] +
      "</div>"
    );
  }
  function card(a) {
    const groups = modelGroups(a);
    if (a.enabled && groups.length) return groupCard(a, groups);
    const m = primary(a),
      other = metrics(a)[1];
    return button(
      "select:" + a.id,
      '<span class="line">' +
        acctLine(a) +
        stateBadge(a) +
        '</span><span class="split value"><span class="num ' +
        (risk(a) ? "gold" : "") +
        '">' +
        shortVal(a) +
        "</span><small>" +
        esc(m?.label || "") +
        "</small></span>" +
        (a.enabled ? meter(a, m) : "") +
        (m && a.enabled
          ? chart(a, m, true)
          : '<span class="blank">' +
            icon(a.enabled ? "database" : "player-pause") +
            "查看详情" +
            "</span>") +
        '<span class="split end"><small class="clip">' +
        (other ? esc(other.label) + " " + format(other, true) : "") +
        "</small><small>" +
        (m?.reset && !stale(a)
          ? resetTime(m.reset)
          : a.updated
            ? (stale(a) ? "缓存 " : "更新 ") + clock(a.updated)
            : "") +
        "</small></span>",
      "card " + (risk(a) ? "risk" : ""),
    );
  }
  function cards() {
    const enabled = data.accounts.filter((a) => a.enabled);
    return (
      '<div class="ovhead split"><div class="line"><h3>' +
      enabled.length +
      ' 个启用账户</h3><span class="gold">' +
      enabled.filter(risk).length +
      ' 个偏低</span><span class="dim">' +
      enabled.filter(stale).length +
      ' 个异常</span></div><div class="line">' +
      periods() +
      button("manage", icon("user-cog") + "管理账户", "edge") +
      ib("add", "plus", "添加平台") +
      '</div></div><div class="cards">' +
      data.accounts.map(card).join("") +
      '</div><div class="infofoot">' +
      icon("info-circle") +
      "迷你图按平台分别展示窗口已用比例、项目用量或可用余额。点击卡片查看账户详情。</div>"
    );
  }
  render = async () => {
    document.querySelector("#quotaShortcutHint").textContent =
      data.shortcutReady === false
        ? "快捷键未注册，请换一个未占用的组合。"
        : "默认 ⌥ A。刘海关闭时打开主界面额度管理。";
    const request = ++historySeq;
    for (const id of Object.keys(history)) {
      if (!byId(id)?.updated) delete history[id];
    }
    if (!shown) return;
    const a = current() || data.accounts[0];
    selected = a?.id || "";
    let previous = $(".details, .overview")?.scrollTop || 0,
      scroll = $(".accounts .scroll")?.scrollTop || 0;
    let focus = root.activeElement?.dataset.action;
    main.innerHTML =
      '<div class="top split"><div class="line"><h1>AI 额度管理</h1>' +
      group(
        [
          ["B", icon("layout-columns") + "分栏"],
          ["C", icon("layout-grid") + "卡片"],
        ],
        view,
        "view",
      ) +
      '</div><div class="line"><span class="small auto">' +
      (data.settings.interval
        ? "每 " + data.settings.interval + " 分钟刷新"
        : "手动刷新") +
      "</span>" +
      button(
        "refresh",
        icon("refresh") + (data.busy ? "刷新中" : "刷新"),
        "edge",
        "刷新已启用的账户",
        data.busy ? "disabled" : "",
      ) +
      ib("settings", "adjustments-horizontal", "额度设置") +
      "</div></div>" +
      (data.error ? '<div class="message">' + esc(data.error) + "</div>" : "") +
      '<div class="mainbody">' +
      (!a
        ? '<section class="welcome"><div class="line">' +
          platforms.map((p) => logo(p, "big")).join("") +
          "</div><h2>连接你的第一个平台</h2><p>连接后即可查看额度、重置时间和使用趋势。</p>" +
          button("add", icon("plus") + "添加平台", "primary") +
          "</section>"
        : view === "B"
          ? list() +
            '<article class="details scroll">' +
            detail(a) +
            "</article>"
          : '<div class="overview scroll">' + cards() + "</div>") +
      "</div>";
    if (!a) return;
    const pane = $(".details, .overview");
    pane.scrollTop = previous;
    if (view === "B") $(".accounts .scroll").scrollTop = scroll;
    if (focus)
      $$("button")
        .find((b) => b.dataset.action === focus)
        ?.focus({ preventScroll: true });
    if (view === "B" && !scroll)
      $(".account.active")?.scrollIntoView({ block: "nearest" });
    const jobs = (view === "C" ? data.accounts : [a]).filter(
      (a) => a.updated && history[a.id]?.stamp !== a.updated,
    );
    if (!jobs.length) return;
    try {
      const all = await Promise.all(
        jobs.map((a) => call("history", { id: a.id })),
      );
      if (request !== historySeq) return;
      jobs.forEach((a, i) => (history[a.id] = { ...all[i], stamp: a.updated }));
      render();
    } catch (e) {
      if (request === historySeq) report(e);
    }
  };

  function dialog(title, content, footer) {
    modal.innerHTML =
      '<header class="split rule"><h2 id="qTitle">' +
      title +
      "</h2>" +
      ib("close", "x", "关闭") +
      '</header><div class="inside">' +
      content +
      '<div role="alert" class="error"></div></div><footer class="line">' +
      footer +
      "</footer>";
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  }
  const field = (title, el) =>
    '<label class="field"><span>' + title + "</span>" + el + "</label>";
  const input = (id, value = "", attributes = "") =>
    '<input id="' + id + '" value="' + esc(value) + '" ' + attributes + ">";
  const check = (id, v) =>
    input(id, "", "type=checkbox " + (v ? "checked" : ""));
  const options = (arr, v) =>
    arr
      .map(
        ([k, x]) =>
          '<option value="' +
          esc(k) +
          '" ' +
          (v == k ? "selected" : "") +
          ">" +
          esc(x) +
          "</option>",
      )
      .join("");
  const submit = (act, txt) =>
    button("close", "取消", "ml") + button(act, txt, "primary");
  const guideText = {
    codex:
      "安装 Codex CLI，在终端运行 codex login 并使用 ChatGPT 登录，再重新检测。",
    agy: "安装官方 agy 1.5.22 或更新版本，运行 agy 并使用订阅账户登录，再重新检测。只安装桌面应用可能无法查询。",
    gemini:
      "安装 Google Cloud CLI，运行 gcloud auth login 登录。查询项目用量还需要 Cloud Monitoring 读取权限。",
  };
  const platforms = ["codex", "agy", "deepseek", "gemini", "opencode"];
  const localDefault = (p) =>
    data.accounts.find((a) => a.provider === p && !a.source);
  const isCli = (p) => p === "codex" || p === "agy";
  function platformRow(p, installed) {
    const added = data.accounts.filter((a) => a.provider === p);
    const current = isCli(p) && localDefault(p);
    const missing = installed[p] === false;
    const note = {
      codex: "使用本机 Codex 登录",
      agy: "使用本机 agy 登录",
      deepseek: "用 API Key 查询余额",
      gemini: "按 Google Cloud 项目查询用量",
      opencode: "Google AI Ultra 第三方月额度",
    }[p];
    const subtitle = missing
      ? "未检测到 " +
        {
          codex: "Codex CLI",
          agy: "agy 命令行工具",
          gemini: "gcloud 命令行工具",
        }[p]
      : current
        ? (current.enabled
            ? current.error
              ? "连接异常"
              : current.updated
                ? "已连接"
                : "已添加"
            : "已停用") +
          " · " +
          current.name
        : added.length
          ? "已添加 " + added.length + " 个账户"
          : note;
    const action = (op, text, css = "edge") =>
      button(op + ":" + p, text, css, providers[p] + " · " + text);
    const controls =
      p === "opencode"
        ? "<small>暂不支持</small>"
        : missing
          ? action("help", "查看引导")
          : p === "deepseek"
            ? action("key", "填写 Key")
            : p === "gemini"
              ? action("projects", "选择项目")
              : current
                ? (current.error && current.enabled
                    ? action("help", "修复连接", "v")
                    : button("inspect:" + current.id, "查看账户", "v")) +
                  action("other", "添加其他")
                : action("connect", "一键连接", "primary");
    return (
      '<section class="platform" data-source="' +
      p +
      '"><div class="line">' +
      logo(p) +
      '<div class="grow"><b>' +
      providers[p] +
      '</b><small class="clip">' +
      esc(subtitle) +
      "</small></div>" +
      controls +
      '</div><div class="connect-body" hidden></div></section>'
    );
  }

  let attempt = "";
  function cancelAttempt() {
    if (!attempt) return;
    const id = attempt;
    attempt = "";
    void call("cancel", { attempt: id }).catch(() => {});
  }
  function addPlatforms(repair = null) {
    dialog(
      "添加平台",
      '<div class="connect-list" aria-live="polite">正在检测本机工具…</div>',
      '<small class="grow">连接后自动启用，名称和提醒阈值可在账户里修改。</small>',
    );
    const list = $(".connect-list");
    call("tools")
      .then((installed) => {
        if (!list.isConnected) return;
        list.innerHTML = platforms
          .map((p) => platformRow(p, installed))
          .join("");
        if (repair) help(repair.provider, repair.error, repair.id);
      })
      .catch((e) => {
        if (list.isConnected)
          list.innerHTML = esc(e.message) + button("add", "重新检测", "edge");
      });
  }
  function expandPlatform(p, html) {
    const section = $('.platform[data-source="' + p + '"]');
    for (const box of $$(".connect-body")) {
      box.replaceChildren();
      box.hidden = true;
    }
    const box = section.querySelector(".connect-body");
    box.hidden = false;
    box.innerHTML = html;
    box.querySelector("input,select")?.focus({ preventScroll: true });
    box.scrollIntoView({ block: "nearest" });
    return box;
  }
  function help(p, error = "", account = "") {
    expandPlatform(
      p,
      (error ? '<div class="red" role="alert">' + esc(error) + "</div>" : "") +
        "<p>" +
        guideText[p] +
        '</p><div class="line">' +
        button("guide:" + p, "官方安装指南", "v") +
        button(
          "retry:" + p + (account ? ":" + account : ""),
          "重新检测",
          "edge ml",
        ) +
        "</div>",
    );
  }
  function chooseKey() {
    expandPlatform(
      "deepseek",
      input(
        "connectKey",
        "",
        "type=password autocomplete=new-password maxlength=1024 required class=full aria-label='DeepSeek API Key' placeholder='粘贴 DeepSeek API Key'",
      ) +
        '<div class="line wrap"><small>仅保存到 macOS 钥匙串</small>' +
        button("guide:deepseek", "获取 Key", "v") +
        button("connect:deepseek", "验证并添加", "primary ml") +
        "</div>",
    );
  }
  function otherLogin(p) {
    const dir = p === "codex" ? "CODEX_HOME" : "HOME";
    expandPlatform(
      p,
      "<p>使用另一个已登录的独立 " +
        dir +
        ' 目录。不会修改当前登录。</p><div class="line">' +
        input(
          "connectSource",
          "",
          "required class=grow aria-label='" +
            dir +
            "' placeholder='登录目录的绝对路径'",
        ) +
        button("directory", "选择目录", "edge") +
        button("connect:" + p, "验证并添加", "primary") +
        "</div>",
    );
  }
  function chooseProject(manual = false) {
    const box = expandPlatform(
      "gemini",
      "<small>正在读取当前 gcloud 账户的项目…</small>",
    );
    function choices(rows, message) {
      if (!box.isConnected || box.firstElementChild !== loading) return;
      const available = rows.filter(
        (row) =>
          !data.accounts.some(
            (a) => a.provider === "gemini" && a.source === row.id,
          ),
      );
      const picker = available.length
        ? '<select class="grow" aria-label="Google Cloud 项目" id="connectSource">' +
          options(
            available.map((row) => [
              row.id,
              row.name && row.name !== row.id
                ? row.name + " · " + row.id
                : row.id,
            ]),
            available[0].id,
          ) +
          "</select>"
        : input(
            "connectSource",
            "",
            "required class=grow aria-label='Google Cloud 项目 ID' placeholder='输入项目 ID'",
          );
      box.innerHTML =
        (message ? '<p role="alert">' + esc(message) + "</p>" : "") +
        '<div class="line">' +
        picker +
        button("connect:gemini", "连接项目", "primary") +
        '</div><div class="line wrap"><small>需要项目监控读取权限，单独的 Key 无法查询。</small>' +
        (available.length
          ? button("manual:gemini", "手动输入 ID", "v ml")
          : button("projects:gemini", "刷新项目", "v ml")) +
        "</div>";
      box.querySelector("input,select")?.focus({ preventScroll: true });
      box.scrollIntoView({ block: "nearest" });
    }
    const loading = box.firstElementChild;
    if (manual) return choices([], "");
    call("projects")
      .then((rows) =>
        choices(rows, rows.length ? "" : "未找到项目，可以手动输入项目 ID。"),
      )
      .catch((e) => choices([], e.message));
  }

  async function connect(p, btn) {
    const section = btn.closest(".platform");
    const key = section.querySelector("#connectKey"),
      source = section.querySelector("#connectSource");
    const invalid = [key, source].find((field) => field && !field.value.trim());
    if (invalid) {
      invalid.value = "";
      invalid.reportValidity();
      return;
    }
    const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
    attempt = token;
    const label = btn.textContent;
    const fields = $$(
      ".connect-list button, .connect-list input, .connect-list select",
    );
    fields.forEach((el) => (el.disabled = true));
    btn.textContent = "验证中…";
    const id = await call("connect", {
      provider: p,
      attempt: token,
      source: source?.value.trim() || "",
      secret: key?.value.trim() || "",
    })
      .catch((e) => {
        if (attempt !== token) return;
        if (isCli(p) && !source) help(p, e.message);
        else {
          const box = section.querySelector(".connect-body");
          const error = document.createElement("div");
          error.setAttribute("role", "alert");
          error.className = "red";
          error.textContent = e.message;
          box.querySelector('[role="alert"]')?.remove();
          box.append(error);
          error.scrollIntoView({ block: "nearest" });
        }
      })
      .finally(() => {
        fields.forEach((el) => (el.disabled = false));
        btn.textContent = label;
      });
    if (attempt !== token) return;
    attempt = "";
    if (!id) {
      key?.focus();
      return;
    }
    if (key) key.value = "";
    modal.close();
    await load();
    select(id);
    helpers.setToast(providers[p] + " 已连接");
  }

  async function retry(p, btn, account) {
    btn.disabled = true;
    const installed = await call("tools").finally(() => (btn.disabled = false));
    if (!btn.isConnected) return;
    if (!installed[p]) return help(p, "仍未检测到工具，请检查安装位置。");
    const section = btn.closest(".platform");
    section.outerHTML = platformRow(p, installed);
    if (p === "gemini" && !account) return chooseProject();
    const existing = byId(account) || localDefault(p);
    if (existing) {
      modal.close();
      select(existing.id);
      if (existing.enabled) await call("refresh", { id: existing.id });
      return;
    }
    return connect(p, $('[data-action="connect:' + p + '"]'));
  }

  function edit(a) {
    const p = a.provider;
    const key = ["deepseek", "gemini"].includes(p),
      cli = ["codex", "agy"].includes(p);
    const html =
      field(
        "平台",
        '<span class="line">' + logo(p, "tiny") + providers[p] + "</span>",
      ) +
      field(
        "账户名称",
        input("name", a?.name || providers[p], "required maxlength=32"),
      ) +
      field("启用账户", check("enabled", a?.enabled ?? true)) +
      (cli
        ? field(
            p === "codex" ? "CODEX_HOME" : "独立 HOME",
            input("source", a?.source, 'placeholder="留空使用默认登录"'),
          )
        : "") +
      (p === "gemini"
        ? field(
            "项目 ID",
            input("source", a?.source, 'placeholder="Google Cloud 项目 ID"'),
          ) +
          field(
            "授权账户",
            input("login", a?.login, 'placeholder="默认使用当前 gcloud 账户"'),
          )
        : "") +
      (key
        ? field(
            "API Key" + (p === "gemini" ? "（可选）" : ""),
            input(
              "secret",
              "",
              'type="password" maxlength="1024" autocomplete="new-password" placeholder="' +
                (a?.hasKey
                  ? "已保存在钥匙串，留空保持不变"
                  : "仅保存在 macOS 钥匙串") +
                '"',
            ),
          ) +
          (a?.hasKey && p === "gemini"
            ? field("移除原 Key", check("clearKey", false))
            : "")
        : "") +
      (cli || p === "deepseek"
        ? field(
            p === "deepseek"
              ? "余额提醒阈值（原币种）"
              : "剩余提醒阈值（% 或次数）",
            input(
              "threshold",
              a?.threshold ?? (cli ? 20 : 10),
              'type="number" min="0" required step="0.01" max="' +
                (cli ? 100 : 1000000) +
                '"',
            ),
          )
        : "") +
      "<p>" +
      esc(info[p]) +
      "</p>" +
      (a && (cli || key)
        ? "<p>更换授权来源或密钥会重新开始记录此账户的历史。保留原记录请另建账户。</p>"
        : "");
    dialog(
      "编辑账户",
      html,
      button("remove:" + a.id, "移除账户", "red") +
        submit("save:" + a.id + ":" + p, "保存"),
    );
  }
  function manage() {
    dialog(
      "账户管理",
      "<p>停用后不再刷新，也不在刘海展示。可用箭头调整主界面的账户顺序。</p>" +
        data.accounts
          .map(
            (a, i) =>
              '<div class="listline line">' +
              acctLine(a) +
              button(
                "enable:" + a.id,
                a.enabled ? "停用" : "启用",
                a.enabled ? "" : "green",
              ) +
              ib("up:" + a.id, "chevron-up", "上移", !i) +
              ib(
                "down:" + a.id,
                "chevron-down",
                "下移",
                i === data.accounts.length - 1,
              ) +
              ib("edit:" + a.id, "pencil", "编辑账户") +
              "</div>",
          )
          .join(""),
      button("add", icon("plus") + "添加平台", "edge") +
        button("close", "完成", "primary ml"),
    );
  }
  function settings() {
    const s = data.settings;
    dialog(
      "额度设置",
      field(
        "自动刷新",
        '<select id="interval">' +
          options(
            [0, 1, 5, 10, 15, 30, 60].map((n) => [n, n ? n + " 分钟" : "关闭"]),
            s.interval,
          ) +
          "</select>",
      ) +
        field(
          "额度快捷键",
          button("shortcut", esc(shortcut.value) + " · 修改", "edge"),
        ) +
        field("低额度与余额不足通知", check("notify", s.notify)) +
        field("额度恢复通知", check("recover", s.recover)) +
        '<div class="field"><label class="line">免打扰时段' +
        check("quiet", s.quiet) +
        '</label><div class="line">' +
        input("start", s.start, 'aria-label="开始时间" type="time" required') +
        "至" +
        input("end", s.end, 'aria-label="结束时间" type="time" required') +
        "</div></div>" +
        '<p>提醒阈值在各账户内设置。静默期间不发送通知，系统通知需在 macOS 设置中允许。</p><h3>刘海展示</h3><p>每个平台选择一个启用的账户，使用箭头调整顺序。只展示本机缓存。</p><div id="order">' +
        s.order
          .map((p) => {
            const arr = data.accounts.filter(
              (a) => a.enabled && a.provider === p,
            );
            return (
              '<div data-platform="' +
              p +
              '"><div class="line listline"><label class="line grow">' +
              check("visible-" + p, !s.hidden.includes(p)) +
              logo(p, "tiny") +
              providers[p] +
              '</label><select aria-label="' +
              providers[p] +
              ' 展示账户" id="pick-' +
              p +
              '">' +
              options(
                arr.length
                  ? arr.map((a) => [a.id, a.name])
                  : [["", "暂无账户"]],
                s.picks[p],
              ) +
              "</select>" +
              ib("raise", "chevron-up", "上移") +
              ib("lower", "chevron-down", "下移") +
              "</div>" +
              (p === "agy"
                ? '<label class="line notch-model">' +
                  check("notchClaude", !s.hideNotchClaude) +
                  "显示 Claude / GPT 共享额度</label>"
                : "") +
              "</div>"
            );
          })
          .join("") +
        "</div>",
      submit("saveSettings", "保存设置"),
    );
  }
  async function act(btn) {
    const [cmd, arg, p] = btn.dataset.action.split(":");
    const a = byId(arg);
    const value = (id) => $("#" + id)?.value?.trim() || "",
      checked = (id) => $("#" + id).checked;
    switch (cmd) {
      case "view":
        return setView(arg);
      case "select":
        if ($(".details")) $(".details").scrollTop = 0;
        return select(arg);
      case "period":
        period = +arg;
        return render();
      case "metric":
        metricId = metrics(current())[+arg].id;
        return render();
      case "settings":
        return settings();
      case "shortcut":
        modal.close();
        return helpers.settings();
      case "manage":
        return manage();
      case "add":
        return addPlatforms();
      case "repair":
        return addPlatforms(a);
      case "directory": {
        const el = $("#connectSource");
        const dir = await call("directory");
        if (dir && el.isConnected) el.value = dir;
        return;
      }
      case "help":
        return help(arg);
      case "key":
        return chooseKey();
      case "projects":
        return chooseProject();
      case "manual":
        return chooseProject(true);
      case "other":
        return otherLogin(arg);
      case "guide":
        return call("guide", { provider: arg });
      case "inspect":
        modal.close();
        return select(arg);
      case "retry":
        return retry(arg, btn, p);
      case "connect":
        return connect(arg, btn);
      case "edit":
        return edit(a);
      case "remove":
        return dialog(
          "移除账户",
          "<p>移除 " +
            esc(a.name) +
            " 的本地记录、历史和对应钥匙串条目？平台账户和原有 CLI 登录不受影响。</p>",
          submit("confirm:" + a.id, "确认移除"),
        );
      case "confirm":
        await call("remove", { id: a.id });
        delete history[a.id];
        modal.close();
        return load();
      case "up":
      case "down":
        await call("move", { id: a.id, direction: cmd === "up" ? -1 : 1 });
        await load();
        return manage();
      case "enable":
        await call("enable", { id: a.id, enabled: !a.enabled });
        await load();
        if (modal.open) manage();
        return;
      case "save": {
        if (!$$("dialog input").every((i) => i.reportValidity())) return;
        const id = await call("save", {
          id: arg,
          version: a?.version || 0,
          provider: p,
          name: value("name"),
          source: value("source"),
          login: value("login"),
          threshold: Number(value("threshold")),
          enabled: checked("enabled"),
          secret: value("secret"),
          clearKey: !!$("#clearKey")?.checked,
        });
        if ($("#secret")) $("#secret").value = "";
        modal.close();
        await load();
        return select(id);
      }
      case "raise":
      case "lower": {
        const el = btn.closest("[data-platform]");
        if (cmd === "raise") el.previousElementSibling?.before(el);
        else el.nextElementSibling?.after(el);
        return;
      }
      case "saveSettings": {
        if (!$$("dialog input").every((i) => i.reportValidity())) return;
        const order = $$("#order [data-platform]").map(
          (el) => el.dataset.platform,
        );
        await call("settings", {
          interval: +value("interval"),
          notify: checked("notify"),
          recover: checked("recover"),
          quiet: checked("quiet"),
          start: value("start"),
          end: value("end"),
          order,
          hidden: order.filter((p) => !checked("visible-" + p)),
          hideNotchClaude: !checked("notchClaude"),
          picks: Object.fromEntries(order.map((p) => [p, value("pick-" + p)])),
        });
        modal.close();
        await load();
        helpers.setToast("额度设置已保存");
        return;
      }
      case "refresh": {
        if (!data.accounts.some((a) => a.enabled && !unavailable(a)))
          return helpers.setToast("请先连接并启用可查询的账户");
        await call("refresh", arg ? { id: arg } : null);
        return load();
      }
    }
  }
  root.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    if (btn.dataset.action === "close") {
      cancelAttempt();
      modal.close();
      return;
    }
    if (acting || attempt) return;
    if (btn.dataset.action.startsWith("connect:")) {
      void act(btn).catch(report);
      return;
    }
    acting = true;
    try {
      await act(btn);
    } catch (error) {
      report(error);
    } finally {
      acting = false;
    }
  });
  modal.addEventListener("cancel", cancelAttempt);
  modal.addEventListener("keydown", (e) => {
    if (
      !e.isComposing &&
      e.key === "Enter" &&
      e.target.matches(".connect-body input")
    ) {
      e.preventDefault();
      e.target.closest(".connect-body").querySelector(".primary")?.click();
    }
  });
  modal.addEventListener("close", () => {
    if (!modal.open) {
      cancelAttempt();
      modal.replaceChildren();
    }
  });
  function pointInfo(el, index) {
    const points = [...el.querySelectorAll("circle")],
      i = Math.max(0, Math.min(index, points.length - 1));
    el.dataset.index = i;
    el.querySelector("output").textContent = points[i].textContent;
  }
  root.addEventListener("pointermove", (e) => {
    const el = e.target.closest(".app-chart");
    if (!el) return;
    const dist = (p) => Math.abs(p.getBoundingClientRect().left - e.clientX);
    const points = [...el.querySelectorAll("circle")];
    pointInfo(
      el,
      points.indexOf(points.reduce((a, b) => (dist(a) < dist(b) ? a : b))),
    );
  });
  root.addEventListener("keydown", (e) => {
    const el = e.target.closest(".app-chart");
    if (el && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      pointInfo(
        el,
        Number(el.dataset.index || 0) + (e.key === "ArrowLeft" ? -1 : 1),
      );
    }
  });
  setInterval(() => {
    if (shown) updateResetTimes(main);
  }, 30000);
})();
