import { icon, ib } from "./ui.js";
import { paper } from "./paper.js";
import { timeView } from "./timestamp.js";
import { jsonView, jwtView, diffView } from "./editors.js";

const tabs = [
  ["toolJson", "JSON", "json", jsonView],
  ["toolTime", "时间戳", "time", timeView],
  ["toolJwt", "JWT", "jwt", jwtView],
  ["toolCalc", "计算稿纸", "calc", paper],
  ["textDiff", "文本对比", "diff", diffView]
];
const lastTool = "developerTools.tab";
export function mount(host, invoke) {
  const root = host.attachShadow({mode:"open"});
  root.innerHTML = `<link rel="stylesheet" href="./tools-panel.css">
    <header><nav aria-label="切换工具"></nav><div id="actions"></div></header>
    <main></main><footer><span role="status"></span><span id="tips"></span></footer>`;
  const $ = sel => root.querySelector(sel);
  const bar = $("header"), actions = $("#actions"), work = $("main");
  let pinned = false, current, active = false, available = [], message = "", timer;
  const views = new Map();
  const status = value => { message = value; $("footer span").textContent = value; };
  function notify(value) {
    clearTimeout(timer);
    $("footer span").textContent = value;
    timer = setTimeout(() => status(message), 1750);
  }
  async function copy(value) {
    if (!value) return notify("没有可复制的内容");
    try {
      await navigator.clipboard.writeText(value);
      notify("已复制");
    } catch {
      // 部分 WebKit 环境没有异步剪贴板接口，仍只在用户点击时复制。
      const focused = root.activeElement;
      const input = document.createElement("textarea");
      input.value = value;
      input.className = "copy-fallback";
      root.append(input);
      input.select();
      try { notify(document.execCommand("copy") ? "已复制" : "复制失败，请手动复制"); }
      finally { input.remove(); focused?.focus(); }
    }
  }
  function select(tab, remember = true) {
    const previous = views.get(current);
    previous?.hide?.();
    if (previous) previous.el.hidden = true;
    // 主窗口离开 JWT 仍立即清空；浮窗只在本次内存会话中保留，随原生窗口销毁。
    if (!invoke && current?.[0] === "toolJwt" && current !== tab) discard(current);
    current = tab;
    if (tab && remember) localStorage.setItem(lastTool, tab[0]);
    $("nav").innerHTML = available.map(t => {
      const n = tabs.indexOf(t) + 1;
      return `<button title="${t[1]}  ⌘${n}" data-index="${n}" aria-pressed="${t===tab}">${icon(t[2])}${t[1]}</button>`;
    }).join("");
    actions.innerHTML = invoke ? ib("pin", pinned ? "取消固定" : "固定浮窗", "pin") + '<i></i>' + ib("close","关闭 Esc","close") : "";
    if (invoke) actions.firstChild.setAttribute("aria-pressed", pinned);
    $("footer").hidden = !invoke && tab?.[0] === "textDiff";
    status("");
    $("#tips").textContent = "";
    if (!tab) {
      work.innerHTML = '<p>请在「设置 › 功能管理」中开启需要的工具</p>';
      return;
    }
    work.querySelector(":scope > p")?.remove();
    if (!views.has(tab)) {
      const el = document.createElement("section");
      work.append(el);
      if (!invoke && tab[0] === "textDiff") {
        el.innerHTML = "<slot></slot>";
        views.set(tab, {el, show: () => host.querySelector("#textDiffLeftInput")?.focus()});
      } else {
        const api = tab[3]({el, status, copy, actions, notify, floating: !!invoke, tips: $("#tips")});
        views.set(tab, {el, ...api});
      }
    }
    const view = views.get(tab);
    view.el.hidden = false;
    view.show();
  }
  function discard(tab) {
    const view = views.get(tab);
    view?.dispose?.();
    view?.el.remove();
    views.delete(tab);
  }
  $("nav").onclick = event => {
    const n = event.target.closest("button")?.dataset.index;
    if (n) select(tabs[n-1]);
  };
  if (invoke) {
    bar.onmousedown = event => {
      if (event.button === 0 && !event.target.closest("button")) invoke("drag");
    };
    actions.onclick = async event => {
      const button = event.target.closest("button");
      if (button?.dataset.do === "close") return invoke("close");
      if (button?.dataset.do !== "pin") return;
      const next = !pinned;
      await invoke("pin", next);
      pinned = next;
      button.setAttribute("aria-pressed", pinned);
      button.title = pinned ? "取消固定" : "固定浮窗";
      button.setAttribute("aria-label", button.title);
    };
  }
  window.addEventListener("keydown", event => {
    if (!active || event.isComposing || !event.metaKey || event.altKey || event.shiftKey || event.ctrlKey) return;
    if (!/^[1-5]$/.test(event.key)) return;
    const tab = tabs[Number(event.key)-1];
    if (available.includes(tab)) { event.preventDefault(); select(tab); }
  });
  return {
    update(on, modules, restoreDiff) {
      if (active && !on) views.get(current)?.hide?.();
      const next = tabs.filter(([key]) => modules?.[key] !== false);
      const changed = next.length !== available.length || next.some((t,i) => t !== available[i]);
      available = next;
      for (const tab of views.keys()) {
        if (!next.includes(tab) || (!on && tab[0] === "toolJwt")) discard(tab);
      }
      if (on && (!active || changed || restoreDiff)) {
        const wanted = restoreDiff ? "textDiff" : active ? current?.[0] : localStorage.getItem(lastTool);
        select(next.find(t => t[0] === wanted) || next.find(t => t[0] === "toolCalc") || next[0], !!restoreDiff);
      }
      active = on;
    }
  };
}
