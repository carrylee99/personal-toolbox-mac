(() => {
  const popup = document.getElementById("floatingTools");
  const invoke = (op, ...args) => window.__TAURI__.core.invoke("dispatch", { op: "tools:" + op, args });
  if (popup) {
    // 首次载入工具包时不丢弃紧接着全局快捷键按下的数字。
    let ready = false, pendingKey;
    window.addEventListener("keydown", event => {
      if (!ready && !event.isComposing && !event.repeat && !event.altKey && !event.metaKey &&
          !event.ctrlKey && !event.shiftKey && /^(Digit|Numpad)[1-5]$/.test(event.code)) {
        pendingKey = event.code;
        event.preventDefault();
      }
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) invoke("close");
    });
    // 浮窗从不启动主窗口的数据服务，仅在打开期间接收外观和功能开关。
    (async () => {
      const { mount } = await import("./tools-panel.js");
      const panel = mount(popup, invoke);
      const apply = config => {
        document.documentElement.dataset.theme = config.theme || "dark";
        panel.update(true, config.modules);
      };
      await window.__TAURI__.event.listen("tools:changed", event => apply(event.payload));
      await window.__TAURI__.event.listen("tools:home", () => {
        pendingKey = null;
        panel.home();
      });
      apply(await invoke("config"));
      ready = true;
      if (pendingKey && !document.hidden) panel.openNumber(pendingKey);
    })().catch(() => { popup.textContent = "工具箱打开失败，请按 Esc 后重试"; });
    return;
  }

  document.querySelector('[data-module="textDiff"]').insertAdjacentHTML("beforebegin",
    '<button class="nav-button" type="button" data-module="tools" aria-label="开发工具" title="开发工具"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg><span class="nav-label">开发工具</span><svg class="tools-chevron nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5-7 7 7 7"/></svg></button>');
  document.querySelector('[data-settings-pane="shortcuts"]').insertAdjacentHTML("beforeend",
    '<section class="settings-card panel"><label class="field"><span>展开 / 收起极速工具箱</span><input id="toolsShortcut" class="shortcut-input" type="text" readonly autocomplete="off"></label><div class="inline-actions"><button id="saveToolsShortcut" class="primary" type="button">保存快捷键</button></div></section>');

  const diff = document.getElementById("textDiffModule");
  const host = document.createElement("section");
  host.id = "toolsModule";
  host.className = "module";
  host.setAttribute("aria-label", "开发工具");
  diff.before(host);
  const toolsButton = document.querySelector('.nav-button[data-module="tools"]');
  let panel, loading, active, modules, restore;
  function showRail(show) {
    host.classList.toggle("rail-hidden", !show);
    toolsButton.setAttribute("aria-expanded", show);
    toolsButton.title = show ? "收起工具栏" : "展开工具栏";
  }
  // 首次点击由主导航负责进入模块，再次点击只开合工具栏，保留当前编辑内容。
  toolsButton.addEventListener("click", () => {
    if (active) showRail(host.classList.contains("rail-hidden"));
  });
  window.developerTools = {
    shortcut: document.getElementById("toolsShortcut"),
    activate(on, config, restoreDiff) {
      if (on && !active) showRail(true);
      if (!on && active) {
        toolsButton.removeAttribute("aria-expanded");
        toolsButton.title = "开发工具";
      }
      active = on;
      modules = config?.modules;
      restore ||= restoreDiff;
      host.classList.toggle("is-active", on);
      // 复用原页面节点，既有输入、对比模式和事件监听都随之保留。
      if (modules?.tools === false) {
        if (host.contains(diff)) host.after(diff);
      } else if (on && !host.contains(diff)) host.append(diff);
      if (panel) {
        panel.update(active, modules, restore);
        restore = false;
      } else if (on && !loading) {
        loading = import("./tools-panel.js").then(({ mount }) => {
          panel = mount(host);
          panel.update(active, modules, restore);
          restore = false;
        }).catch(() => {
          loading = null;
          if (!host.shadowRoot) {
            if (host.contains(diff)) host.after(diff);
            host.textContent = "工具加载失败，请重新打开开发工具";
          }
        });
      }
    }
  };
})();
