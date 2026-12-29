// 复用桌面端公开的 API 契约，避免维护第二份方法名和参数表。
import "../../electron/preload.js";
import { mountModules, enabled } from "./modules.js";
import { call } from "./files.js";
import { ipcRenderer } from "./desktop.js";

// 加入现有 ready 屏障，冷启动刘海也能收到首个展开事件。
window.toolbox.quota = {
  invoke: (action, data) => call("quota:" + action, data ?? null),
  on: (event, fn) => ipcRenderer.on("quota:" + event, (_, payload) => fn(payload)),
  setPanel: visible => call("notch:quotaView", visible)
};

window.toolbox.features = {mountModules, enabled};
window.toolbox.triggerShortcut = accelerator => call("shortcut:trigger", accelerator);

window.toolbox.config.setMemoFontSize = size => call("config:setMemoFontSize", size);
window.toolbox.memo.restoreDelayed = targets => call("memo:restoreDelayed", targets);
window.toolbox.memo.undoRestore = token => call("memo:undoRestore", token);

document.addEventListener("mousedown", event => {
  if (event.button !== 0 || event.target.closest("button,input,textarea,a,select,[contenteditable]")) {
    return;
  }
  if (event.target.closest(".quick-shell")) {
    call("quickMemo:drag").catch(error => console.error("极速备忘拖动失败", error));
  } else if (event.target.closest(".app-sidebar,.module-head,.panel-head")) {
    window.__TAURI__.window.getCurrentWindow().startDragging();
  }
});
