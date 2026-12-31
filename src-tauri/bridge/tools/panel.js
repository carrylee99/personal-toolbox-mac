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
const mainLabels = {
  toolJson: ["JSON 编辑", "JSON 编辑器"],
  toolTime: ["时间戳", "时间戳转换"],
  toolJwt: ["JWT 解析", "JWT 解析"],
  toolCalc: ["计算稿纸", "计算稿纸"],
  textDiff: ["文本对比", "文本对比"]
};

// 主窗口直接进入工具页，浮窗始终从横向菜单进入。两者分别记忆选择。
const launcher = `<div id="launcher">
      <nav id="menu" class="strip" aria-label="开发工具"></nav>
      <div id="help"></div>
    </div>`;
const popupTitle = `${ib("prev","返回工具菜单","back")}
  <button id="current" aria-expanded="false" aria-controls="toolsJump"></button>`;

export function mount(host, invoke) {
  const lastTool = invoke ? "developerTools.tab" : "developerTools.mainTab";
  const root = host.attachShadow({mode:"open"});
  const page = `<header hidden>
      ${invoke ? popupTitle : '<h2 id="current"></h2>'}
      <div id="toolbar"></div><div id="actions"></div>
    </header>
    ${invoke ? '<nav id="toolsJump" class="strip" aria-label="切换工具" hidden></nav>' : ""}
    <main hidden></main><footer hidden><span role="status"></span><span id="tips"></span></footer>`;
  root.innerHTML = '<link rel="stylesheet" href="./tools-panel.css">' + (invoke ? launcher + page :
    `<nav id="toolTabs" role="tablist" aria-label="开发工具" aria-orientation="vertical"></nav>
     <div id="toolPage" role="tabpanel">${page}</div>
     <p id="emptyTools" hidden>请在「设置 › 功能管理」中开启需要的工具</p>`);
  const $ = sel => root.querySelector(sel);
  const bar = $("header"), actions = $("#actions"), work = $("main");
  const menu = $("#menu"), jump = $("#toolsJump"), title = $("#current");
  const rail = $("#toolTabs");
  let large = localStorage.getItem("developerTools.size") !== "compact";
  let resizing = Promise.resolve(), openingKey;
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
  function resize() {
    if (!invoke) return;
    const size = !current ? "menu" : large ? "large" : "compact";
    // 串行发送，防止快速返回时旧的放大请求覆盖菜单尺寸。
    resizing = resizing.then(() => invoke("layout", size)).catch(() => notify("无法调整窗口大小"));
  }
  function sizeButton() {
    return large ? ib("shrink","紧凑窗口","size") : ib("expand","放大窗口","size");
  }
  function toggleJump(open) {
    jump.hidden = !open;
    title.setAttribute("aria-expanded", open);
  }
  function drawMenu() {
    const recent = current || available.find(t => t[0] === localStorage.getItem(lastTool)) || available[0];
    const items = available.map((t,i) =>
      `<button data-tool="${tabs.indexOf(t)+1}" aria-keyshortcuts="${i+1}" class="${t===recent?"recent":""}">${icon(t[2])}<span>${t[1]}</span></button>`).join("");
    jump.innerHTML = items;
    menu.innerHTML = (items || "<span>请在「设置 › 功能管理」中开启工具</span>") +
      (invoke ? '<i></i>'+ib("close","关闭 Esc","close") : "");
    const keys = available.length > 1 ? "1–"+available.length : "1";
    $("#help").innerHTML = (items ? `<span>按数字键直接打开，或点击工具名称。</span><kbd>${keys}</kbd> 选择工具` : "") +
      (invoke ? "<kbd>Esc</kbd> 收起" : "");
  }
  function buildTabs() {
    rail.innerHTML = available.map(t => {
      const n = tabs.indexOf(t) + 1;
      return `<button role="tab" id="toolTab${n}" data-tool="${n}" aria-controls="toolPage"
        aria-keyshortcuts="Meta+${n}">${icon(t[2])}<span>${mainLabels[t[0]][0]}</span></button>`;
    }).join("");
  }
  function showTab(tab) {
    rail.hidden = $("#toolPage").hidden = !tab;
    $("#emptyTools").hidden = !!tab;
    if (!tab) return;
    title.textContent = mainLabels[tab[0]][1];
    for (const button of rail.children) {
      const selected = tabs[button.dataset.tool-1] === tab;
      button.setAttribute("aria-selected", selected);
      button.tabIndex = selected ? 0 : -1;
      if (selected) $("#toolPage").setAttribute("aria-labelledby", button.id);
    }
  }
  function select(tab) {
    const previous = views.get(current);
    previous?.hide?.();
    if (previous) previous.el.hidden = true;
    if (!invoke && current?.[0] === "toolJwt" && current !== tab) discard(current);
    const changedPage = !!current !== !!tab;
    current = tab;
    if (tab) localStorage.setItem(lastTool, tab[0]);
    if (invoke) {
      toggleJump(false);
      drawMenu();
      host.classList.toggle("launcher", !tab);
      $("#launcher").hidden = !!tab;
    } else showTab(tab);
    bar.hidden = work.hidden = !tab;
    $("footer").hidden = !tab || (!invoke && tab[0] === "textDiff");
    $("#toolbar").replaceChildren();
    actions.replaceChildren();
    if (changedPage) resize();
    if (!tab) {
      root.activeElement?.blur();
      return;
    }
    if (invoke) {
      title.innerHTML = icon(tab[2]) + tab[1] + icon("next");
      actions.innerHTML = sizeButton() + ib("pin", pinned ? "取消固定" : "固定浮窗", "pin") + '<i></i>' + ib("close","关闭 Esc","close");
      actions.querySelector('[data-do=pin]').setAttribute("aria-pressed", pinned);
    }
    status("");
    $("#tips").textContent = "";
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
    if (view.toolbar) $("#toolbar").append(view.toolbar);
    view.show();
  }
  function discard(tab) {
    const view = views.get(tab);
    view?.dispose?.();
    view?.el.remove();
    views.delete(tab);
  }
  if (rail) {
    rail.onclick = event => {
      const button = event.target.closest("[role=tab]");
      if (!button) return;
      const tab = tabs[button.dataset.tool-1];
      if (tab !== current) select(tab);
      // 工具初始化会聚焦输入框，键盘导航时让焦点留在标签组。
      if (!event.detail) button.focus();
    };
    rail.onkeydown = event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const index = available.indexOf(current), count = available.length;
      const target = {ArrowDown:(index+1)%count, ArrowUp:(index+count-1)%count, Home:0, End:count-1}[event.key];
      if (target === undefined) return;
      event.preventDefault();
      rail.children[target].click();
    };
  } else {
    for (const strip of [menu, jump]) {
      strip.onclick = event => {
        const button = event.target.closest("button");
        if (button?.dataset.do === "close") return invoke("close");
        if (button?.dataset.tool) select(tabs[button.dataset.tool-1]);
      };
    }
    title.onclick = () => toggleJump(jump.hidden);
    root.addEventListener("focusin", event => {
      if (!event.target.closest("#toolsJump,#current")) toggleJump(false);
    });
    bar.querySelector("[data-do=back]").onclick = () => select(null);
    root.addEventListener("pointerdown", event => {
      if (!event.target.closest("#toolsJump,#current")) toggleJump(false);
    });
    bar.onmousedown = menu.onmousedown = event => {
      if (event.button === 0 && !event.target.closest("button,input")) invoke("drag");
    };
    actions.onclick = async event => {
      const button = event.target.closest("button");
      if (button?.dataset.do === "close") return invoke("close");
      if (button?.dataset.do === "size") {
        large = !large;
        localStorage.setItem("developerTools.size", large ? "large" : "compact");
        button.outerHTML = sizeButton();
        resize();
        return;
      }
      if (button?.dataset.do !== "pin") return;
      const next = !pinned;
      await invoke("pin", next);
      pinned = next;
      button.setAttribute("aria-pressed", pinned);
      button.title = pinned ? "取消固定" : "固定浮窗";
      button.setAttribute("aria-label", button.title);
    };
  }
  function openNumber(code) {
    // 普通数字按可见顺序选择，⌘ 数字仍指向原来的固定工具。
    const tab = available[Number(code.slice(-1))-1];
    if (tab) {
      openingKey = code;
      select(tab);
    }
  }
  window.addEventListener("keyup", event => {
    if (event.code === openingKey) openingKey = null;
  });
  window.addEventListener("keydown", event => {
    if (!active || event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || event.ctrlKey) return;
    // 不接管主窗口其他输入框及弹窗的按键。
    if (!invoke && event.target.closest?.("input,textarea,select,[contenteditable],dialog,[role=dialog]")) return;
    const digit = /^(Digit|Numpad)[1-5]$/.test(event.code) && /^[1-5]$/.test(event.key);
    if (event.metaKey) {
      const tab = digit && tabs[Number(event.key)-1];
      if (available.includes(tab)) {
        event.preventDefault();
        if (!event.repeat) select(tab);
      }
      return;
    }
    if (!invoke) return;
    if (event.repeat && event.code === openingKey) return event.preventDefault();
    if (current && jump.hidden) return;
    if (digit) {
      event.preventDefault();
      if (!event.repeat) openNumber(event.code);
      return;
    }
    const strip = current ? jump : menu;
    const focused = root.activeElement;
    const buttons = [...strip.querySelectorAll("[data-tool]")];
    const target = buttons.includes(focused) ? focused : strip.querySelector(".recent");
    if (event.key === "Escape" && current) {
      event.preventDefault();
      toggleJump(false);
      title.focus();
    } else if (target && ["ArrowLeft","ArrowRight"].includes(event.key)) {
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      buttons[(buttons.indexOf(target)+step+buttons.length)%buttons.length].focus();
    } else if (target && event.key === "Enter" && (current || focused?.dataset.do !== "close")) {
      event.preventDefault();
      if (!event.repeat) target.click();
    }
  }, true);
  return {
    home: () => select(null), openNumber,
    update(on, modules, restoreDiff) {
      if (active && !on) views.get(current)?.hide?.();
      const next = tabs.filter(([key]) => modules?.[key] !== false);
      const changed = next.length !== available.length || next.some((t,i) => t !== available[i]);
      available = next;
      if (rail && changed) buildTabs();
      for (const tab of views.keys()) {
        if (!next.includes(tab) || (!on && tab[0] === "toolJwt")) discard(tab);
      }
      if (on && (!active || changed || restoreDiff)) {
        const wanted = restoreDiff ? tabs[4] : current;
        const fallback = invoke ? null : next.find(t => t[0] === localStorage.getItem(lastTool)) || next[0];
        select(next.includes(wanted) ? wanted : fallback);
      }
      active = on;
    }
  };
}
