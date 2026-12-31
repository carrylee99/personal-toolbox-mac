import { ipcRenderer } from "./desktop.js";

const items = [
  ["dashboard", "主面板", "时间、每日诗词和待办摘要", "启动时跳过主面板"],
  ["memo", "每日备忘", "极速备忘、提醒和刘海待办", "暂停极速备忘、提醒、飞书推送和刘海待办"],
  ["quota", "AI 额度管理", "后台查询、额度通知和刘海额度", "暂停查询和通知，保留账户配置"],
  ["tools", "开发工具", "主窗口左侧切换工具，极速工具箱按 1–5 直接选择", "释放快捷键，保留稿纸和独立文本对比"],
  ["toolJson", "JSON", "格式化、压缩、转义与校验", "隐藏 JSON 入口"],
  ["toolTime", "时间戳", "时间戳与日期双向转换", "隐藏时间戳入口"],
  ["toolJwt", "JWT", "仅本地解析，浮窗关闭后在内存保留 2 分钟", "隐藏 JWT 入口"],
  ["toolCalc", "计算稿纸", "本地自动保存历史稿纸", "隐藏计算稿纸，保留历史"],
  ["textDiff", "文本对比", "并排查看两段文本的差异", "隐藏文本对比入口"],
  ["smoke", "冒烟记录", "管理测试场景、用例和执行记录", "保留已有测试记录"],
  ["notch", "刘海屏", "在屏幕顶部显示日历和已启用的功能", "关闭所有屏幕的顶部感应和刘海快捷键"]
];
const $ = id => document.getElementById(id);
export function enabled(config, key) {
  if (key === "notch") return config?.notch?.enabled !== false;
  return key === "settings" || config?.modules?.[key] !== false;
}

export function mountModules(getConfig, apply, toast) {
  document.querySelector('[data-settings-tab="general"]').insertAdjacentHTML("afterend",
    '<button type="button" data-settings-tab="modules" role="tab">功能管理</button>');
  document.querySelector('[data-settings-pane="general"]').insertAdjacentHTML("afterend", `
    <section class="settings-pane" id="moduleSettings" data-settings-pane="modules" role="tabpanel" aria-label="功能管理">
      <div class="module-options-head"><h3 class="settings-section-title">功能管理</h3>
        <button type="button" id="resetModules">恢复默认</button>
      </div>
      <div id="moduleOptions" class="panel"></div>
      <p class="setting-help" id="moduleSummary" role="status"></p>
    </section>`);

  const rows = items.map(([key, title]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.feature = key;
    button.setAttribute("role", "switch");
    button.setAttribute("aria-label", title);
    button.setAttribute("aria-describedby", "desc-" + key);
    button.innerHTML = `<span class="module-icon" aria-hidden="true"></span>
      <span><strong>${title}</strong><small id="desc-${key}"></small></span>
      <i aria-hidden="true"></i>`;
    const icon = button.firstElementChild;
    if (key === "notch") {
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="3"/><path d="M9 4v3h6V4M8 21h8"/></svg>';
    } else {
      icon.append(document.querySelector(`.nav-button[data-module="${key.startsWith("tool") ? "tools" : key}"] .nav-icon`).cloneNode(true));
    }
    $("moduleOptions").append(button);
    button.onclick = () => save({ [key]: !enabled(getConfig(), key) });
    return button;
  });
  const reset = $("resetModules");
  reset.onclick = () => save(Object.fromEntries(items.map(([key]) => [key, true])));
  const shortcutHints = [["memo","quickMemoShortcutInput"],["notch","notchShortcutInput"],["quota","quotaShortcut"],["tools","toolsShortcut"]]
    .map(([key,id]) => {
      const hint = document.createElement("small");
      hint.className = "setting-help";
      $(id).closest(".settings-card").append(hint);
      return [key,hint];
    });
  const pane = $("moduleSettings");
  const memoPane = document.querySelector('[data-settings-pane="memo"]');
  const message = document.createElement("p");
  message.className = "setting-help";
  message.textContent = "每日备忘已关闭。请先在「功能管理」中开启。";
  memoPane.querySelector("h3").after(message);
  const general = $("notchEnabledInput").closest(".settings-card");
  general.querySelector("strong").textContent = "刘海屏";
  general.querySelector(".checkbox-field span").textContent = "启用所有屏幕的顶部入口";
  general.querySelector(".setting-block-head p").textContent = "与「功能管理」中的刘海屏开关同步。";
  $("notchShortcutInput").previousElementSibling.textContent = "展开 / 收起刘海屏";
  $("quotaShortcut").previousElementSibling.textContent = "打开 AI 额度";
  general.querySelector(".setting-help:last-child").textContent = "悬停在屏幕顶部中央或按快捷键展开。可在「功能管理」中独立开关待办和 AI 额度。";

  function render() {
    const config = getConfig();
    const on = key => enabled(config, key);
    const busy = pane.getAttribute("aria-busy") === "true";
    let count = 0;
    items.forEach(([key, , active, inactive], i) => {
      const button = rows[i];
      const checked = on(key);
      if (checked) count++;
      button.setAttribute("aria-checked", String(checked));
      button.setAttribute("aria-disabled", String(busy));
      let description = active;
      if (key === "dashboard" && !on("memo")) description = "时间和每日诗词";
      if (key === "memo" && !on("notch")) description = "极速备忘、到期提醒和飞书推送";
      if (key === "quota" && !on("notch")) description = "后台查询和额度通知，快捷键打开主窗口";
      button.querySelector("small").textContent = checked ? description : "已关闭 · " + inactive;
    });
    reset.disabled = busy || count === items.length;
    $("moduleSummary").textContent = `已启用 ${count} / ${items.length} 项。设置始终保留，重新开启后沿用原数据和配置。`;
    $("notchEnabledInput").checked = on("notch");
    $("notchEnabledInput").disabled = busy;
    $("previewNotchButton").disabled = busy || !on("notch");
    $("todayTodoTile").hidden = !on("memo");
    for (const id of ["quickMemoEnterToSaveInput", "memoFontReset", "importMemoButton"]) {
      $(id).closest(".settings-card").hidden = !on("memo");
    }
    $("smokeAutoWriteInput").closest(".settings-card").hidden = !on("smoke");
    message.hidden = on("memo");
    for (const card of memoPane.querySelectorAll(".settings-card")) card.hidden = !on("memo");
    for (const [key,hint] of shortcutHints) {
      hint.hidden = on(key) && (key !== "quota" || on("notch"));
      hint.textContent = !on(key) ? "功能已关闭，快捷键已释放。可提前修改组合键。"
        : "刘海屏已关闭，此快捷键会直接打开主窗口的 AI 额度管理。";
    }
  }

  async function save(patch) {
    if (!getConfig() || pane.getAttribute("aria-busy") === "true") return;
    pane.setAttribute("aria-busy", "true");
    render();
    try {
      const config = await ipcRenderer.invoke("config:setModules", patch);
      await apply(config);
    } catch (error) {
      toast("功能设置失败：" + (error.message || error), true);
    } finally {
      pane.removeAttribute("aria-busy");
      render();
    }
  }
  $("notchEnabledInput").addEventListener("change", e => save({notch:e.target.checked}));
  return {render};
}
