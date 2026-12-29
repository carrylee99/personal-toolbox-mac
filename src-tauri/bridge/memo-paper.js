"use strict";

// 新版仅接管列表呈现和详情。筛选、排序、增删、飞书、跨窗口同步仍由公共渲染器处理。
window.createMemoPaper = function ({
  refs, state, api, getMemoNoteById, getMemoTitle, getMemoDetail, isMemoOverdue,
  toDateTimeLocalValue, parseDateTimeLocalValue, formatTime, loadMemo, renderMemo,
  toggleMemoNote, deleteMemoNote, setToast, groupManager, selectMemoGroup, confirmDialog
}) {
  const $ = id => document.getElementById(id);
  const root = refs.memoModule;
  const head = root.querySelector(".module-head");
  head.insertAdjacentHTML("beforeend", `
    <div id="paperViews" role="group" aria-label="备忘视图">
      <button type="button" data-view="list" title="列表视图">列表</button>
      <button type="button" data-view="split" title="分栏视图">分栏</button>
      <button type="button" data-view="cards" title="卡片视图">卡片</button>
    </div>
    <button id="paperNew" class="paper-icon" aria-label="新建备忘" title="新建备忘"></button>
    <button id="paperFilter" hidden></button>`);
  head.querySelector(".module-actions").append($("memoGroups"));
  refs.memoSearchInput.setAttribute("aria-label", "搜索备忘");
  refs.memoSearchLabel.querySelector("span").hidden = true;
  refs.memoForm.hidden = true;
  refs.memoInput.setAttribute("aria-label", "新建备忘标题");
  root.insertAdjacentHTML("beforeend", `
    <div id="paperShade" hidden></div>
    <section id="paper" aria-label="备忘详情">
      <div class="module-head paper-tools">
        <button id="paperClose" class="paper-icon" aria-label="关闭详情" title="关闭详情 (Esc)" hidden></button>
        <button id="paperStatus" aria-live="polite"></button>
        <button id="paperRestore" hidden>移回待办</button>
        <div id="paperShare"><span id="paperShareTip" role="tooltip" hidden>推送待办到飞书</span></div>
        <button id="paperMore" aria-label="更多操作" class="paper-icon" aria-expanded="false" title="更多操作"></button>
        <div id="paperMenu" hidden>
          <button id="paperRestoreAll" hidden>全部移回待办</button>
          <button id="paperManage">管理分组</button>
          <button id="paperDelete">删除备忘</button>
        </div>
      </div>
      <div id="paperBlank"><strong>暂无备忘</strong><button id="paperStart">新建备忘</button></div>
      <div id="paperEditor" hidden>
        <div class="paper-heading">
          <button id="paperCheck" class="check-button"></button>
          <textarea id="paperTitle" aria-label="标题" rows="1" placeholder="备忘标题"></textarea>
        </div>
        <div class="paper-fields">
          <label for="paperGroup">分组</label>
          <div class="paper-choice"><i class="group-dot"></i><span id="paperGroupName"></span><select id="paperGroup" aria-label="分组"></select></div>
          <label id="paperDeadlineLabel" for="paperDue">截止时间</label>
          <div class="paper-time">
            <button id="paperDueLabel" class="paper-choice" aria-expanded="false"></button>
            <div id="paperDate" hidden>
              <input id="paperDue" type="datetime-local" aria-label="截止时间">
              <button id="paperClear">清除</button>
              <button id="paperApply">确定</button>
            </div>
          </div>
        </div>
        <div id="paperBody">
          <div id="paperRead" role="button" tabindex="0" aria-label="编辑详情"></div>
          <textarea id="paperText" aria-label="详情" placeholder="添加详情…" hidden></textarea>
        </div>
      </div>
      <footer id="paperStamp"></footer>
    </section>`);
  const shareButton = refs.pushMemoFeishuButton;
  const shareTip = $("paperShareTip");
  $("paperShare").prepend(shareButton);
  shareButton.classList.add("paper-icon");
  shareButton.removeAttribute("title");
  shareButton.setAttribute("aria-label", shareTip.textContent);
  let shareTimer;
  function hideShareTip() {
    clearTimeout(shareTimer);
    shareTip.hidden = true;
  }
  shareButton.addEventListener("pointerenter", () => {
    hideShareTip();
    shareTimer = setTimeout(() => {
      if (shareButton.matches(":hover:enabled")) shareTip.hidden = false;
    }, 1000);
  });
  for (const event of ["pointerleave", "pointerdown", "blur", "click"]) {
    shareButton.addEventListener(event, hideShareTip);
  }
  shareButton.addEventListener("focus", () => {
    if (shareButton.matches(":focus-visible")) shareTip.hidden = false;
  });
  window.addEventListener("blur", hideShareTip);
  window.addEventListener("keydown", event => {
    if (event.key === "Escape") hideShareTip();
  });
  const title = $("paperTitle"), detail = $("paperText"), read = $("paperRead");
  const due = $("paperDue"), group = $("paperGroup"), status = $("paperStatus");
  const menu = $("paperMenu"), date = $("paperDate");
  const drafts = new Map();
  let current = "";
  const viewKey = "personalToolbox.memoView";
  const views = $("paperViews"), paper = $("paper"), shade = $("paperShade");
  const tools = paper.querySelector(".paper-tools");
  const closeButton = $("paperClose");

  // 切换布局只移动工具按钮，保留搜索、列表、编辑器和进行中的保存。
  function applyView(view) {
    const split = view === "split";
    root.dataset.view = view;
    for (const button of views.children) {
      button.setAttribute("aria-pressed", String(button.dataset.view === view));
    }
    paper.hidden = !split;
    closeButton.hidden = split;
    if (split) {
      tools.prepend(views);
      $("paperMore").before($("paperShare"));
      menu.prepend($("paperRestoreAll"));
      paper.removeAttribute("role");
    } else {
      $("paperNew").before($("paperRestoreAll"), $("paperShare"), views);
      paper.setAttribute("role", "dialog");
    }
    sizeTitle();
  }
  const savedView = localStorage.getItem(viewKey);
  applyView(["list", "cards"].includes(savedView) ? savedView : "split");
  views.onclick = event => {
    const button = event.target.closest("button");
    if (!button || button.dataset.view === root.dataset.view) return;
    closePanels();
    hideShareTip();
    applyView(button.dataset.view);
    localStorage.setItem(viewKey, button.dataset.view);
    button.focus({ preventScroll: true });
    refs.memoList.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  };
  function setDrawer(open) {
    if (root.dataset.view === "split") return;
    paper.hidden = shade.hidden = !open;
    head.inert = refs.memoListView.inert = open;
    if (open) {
      sizeTitle();
      closeButton.focus({ preventScroll: true });
    }
  }
  function closeDrawer() {
    if (shade.hidden) return;
    closePanels();
    setDrawer(false);
    (refs.memoList.querySelector(".is-selected") || $("paperNew")).focus({ preventScroll: true });
  }
  shade.onclick = closeButton.onclick = closeDrawer;
  const fonts = { compact: "紧凑", standard: "标准", comfort: "舒适", large: "大字" };
  document.querySelector('[data-settings-pane="appearance"]').insertAdjacentHTML("beforeend", `
    <section id="memoFontSettings" class="settings-card panel">
      <div class="setting-block-head"><strong id="memoFontLabel">备忘录字体大小</strong>
        <button id="memoFontReset" type="button">恢复默认</button>
      </div>
      <div id="memoFontOptions" role="group" aria-labelledby="memoFontLabel">
        ${Object.entries(fonts).map(([key, label]) => `<button type="button" data-font="${key}">${label}</button>`).join("")}
      </div>
      <div class="memo-font-preview" aria-label="每日备忘字号预览">
        <div><strong>确认上线清单</strong><small>版本 · 今天 16:30</small></div>
        <div><strong>确认上线清单</strong><span>核对发布版本，整理更新说明。</span></div>
      </div>
    </section>`);
  const options = [...$("memoFontOptions").children];
  const reset = $("memoFontReset");
  let pendingFont = "";
  function applyFont(value) {
    const size = pendingFont || (Object.hasOwn(fonts, value) ? value : "standard");
    document.documentElement.dataset.memoFont = size;
    for (const button of options) {
      button.setAttribute("aria-pressed", String(button.dataset.font === size));
      button.setAttribute("aria-disabled", String(!!pendingFont));
    }
    reset.disabled = !!pendingFont || size === "standard";
    requestAnimationFrame(sizeTitle);
  }
  async function saveFont(size) {
    if (pendingFont || document.documentElement.dataset.memoFont === size) return;
    pendingFont = size;
    applyFont(size);
    try {
      await api.config.setMemoFontSize(size);
      state.config.memoFontSize = size;
    } catch (error) {
      setToast("字号保存失败，已恢复原设置：" + error.message, true);
    } finally {
      pendingFont = "";
      applyFont(state.config.memoFontSize);
    }
  }
  options.forEach(button => { button.onclick = () => saveFont(button.dataset.font); });
  reset.onclick = () => saveFont("standard");

  function ink(item) {
    return item?.color || "var(--muted)";
  }

  function relative(time) {
    if (!time) return "未设置";
    const now = new Date(), value = new Date(time);
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const today = day.getTime();
    const tomorrow = day.setDate(day.getDate() + 1);
    const next = day.setDate(day.getDate() + 1);
    const label = time >= today && time < tomorrow ? "今天" : time >= tomorrow && time < next ? "明天"
      : (value.getFullYear() !== now.getFullYear() ? value.getFullYear() + "年" : "")
        + (value.getMonth() + 1) + "月" + value.getDate() + "日";
    return label + " " + toDateTimeLocalValue(time).slice(11);
  }

  function metadata(note) {
    const meta = document.createElement("div");
    meta.className = "paper-meta";
    const item = state.memoGroups.find(g => g.id === note.groupId);
    const dot = document.createElement("i");
    dot.className = "group-dot";
    dot.style.backgroundColor = ink(item);
    const name = document.createElement("span");
    name.textContent = item?.name || "未分组";
    name.title = name.textContent;
    meta.append(dot, name);
    const time = document.createElement("time");
    if (note.completed) time.textContent = "完成于 " + relative(note.completedAt || note.updatedAt);
    else if (note.dueAt) {
      time.textContent = (isMemoOverdue(note) ? "已逾期 " : "") + relative(note.dueAt);
      time.classList.toggle("overdue", isMemoOverdue(note));
    } else time.textContent = "无截止时间";
    meta.append(time);
    const fragment = document.createDocumentFragment();
    const text = getMemoDetail(note).trim();
    if (text) {
      const snippet = document.createElement("p");
      snippet.className = "paper-snippet";
      snippet.textContent = text.slice(0, 300);
      fragment.append(snippet);
    }
    fragment.append(meta);
    return fragment;
  }

  function show(panel, button, open) {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  }
  function closePanels() {
    show(menu, $("paperMore"), false);
    show(date, $("paperDueLabel"), false);
  }
  document.addEventListener("pointerdown", event => {
    if (!event.target.closest("#paperMenu,#paperMore,.paper-time")) closePanels();
  });
  root.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing) return;
    if (!menu.hidden || !date.hidden) {
      const control = menu.hidden ? $("paperDueLabel") : $("paperMore");
      closePanels();
      control.focus();
    } else if (!shade.hidden) {
      closeDrawer();
    }
  });
  $("paperMore").onclick = () => {
    const open = menu.hidden;
    closePanels();
    show(menu, $("paperMore"), open);
    if (open) menu.querySelector("button:not([hidden]):enabled")?.focus();
  };
  $("paperManage").onclick = () => { closePanels(); groupManager.open(); };
  $("paperFilter").onclick = () => { selectMemoGroup("all"); renderMemo(); };

  const restore = $("paperRestore"), restoreAll = $("paperRestoreAll");
  const notices = document.createElement("div");
  notices.id = "paperNotices";
  notices.setAttribute("aria-live", "polite");
  document.body.append(notices);
  let restoring = false;
  function updateActions() {
    const delayed = state.memoSubTab === "delayed";
    restore.hidden = !delayed || !current;
    restore.disabled = restoring || drafts.has(current);
    restoreAll.hidden = !delayed;
    restoreAll.disabled = restoring || !current;
    restoreAll.textContent = state.memoSearch.trim() || state.memoGroupId !== "all" ? "移回筛选结果" : "全部移回待办";
    for (const button of refs.memoList.querySelectorAll(".paper-restore-row")) {
      button.disabled = restoring || drafts.has(button.closest("[data-note-id]").dataset.noteId);
    }
  }
  function restoreButton(note) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = "移回待办";
    button.setAttribute("aria-label", "移回待办，" + getMemoTitle(note));
    button.className = "paper-restore-row paper-icon";
    button.onclick = event => {
      event.stopPropagation();
      moveBack([note]);
    };
    return button;
  }
  async function refreshList() {
    try {
      await loadMemo();
      renderMemo();
    } catch (error) {
      setToast("刷新备忘失败：" + error.message, true);
    }
  }
  function offerUndo(token, count) {
    const bar = document.createElement("div");
    const undo = document.createElement("button");
    undo.type = "button";
    undo.textContent = "撤销";
    bar.append(count === 1 ? "已移回待办" : `已将 ${count} 条任务移回待办`, undo);
    notices.append(bar);
    const timeout = setTimeout(() => bar.remove(), 5000);
    undo.onclick = async () => {
      undo.disabled = true;
      try {
        await api.memo.undoRestore(token);
        clearTimeout(timeout);
        bar.remove();
        setToast("已撤销，任务已回到延期处理");
      } catch (error) {
        setToast("撤销失败：" + error.message, true);
        undo.disabled = false;
      }
      await refreshList();
    };
  }
  async function moveBack(notes, bulk = false) {
    if (restoring || state.memoSubTab !== "delayed" || !notes.length || !notes[0]) return;
    const targets = notes.map(({ id, updatedAt, groupId }) => ({ id, updatedAt, groupId }));
    closePanels();
    restoring = true;
    updateActions();
    try {
      if (bulk && !await confirmDialog("移回待办",
        `将当前列表中的 ${targets.length} 条延期任务移回待办？截止时间和提醒记录保持不变，延期从现在重新计算 ${window.memoUtils.autoDelay(state.config.memo.autoDelay).days} 天。`,
        { confirmText: "移回待办" })) return;
      if (targets.some(note => drafts.has(note.id))) {
        setToast("请先保存正在编辑的备忘", true);
        return;
      }
      const token = await api.memo.restoreDelayed(targets);
      offerUndo(token, targets.length);
    } catch (error) {
      setToast("移回失败：" + error.message, true);
    } finally {
      restoring = false;
      updateActions();
    }
    await refreshList();
  }
  // 失焦保存可能在按下和松开鼠标之间切换选中项。只处理按下时的那条任务。
  let pressedId = "";
  restore.onpointerdown = () => { pressedId = restore.disabled ? "" : current; };
  restore.onclick = event => {
    const id = event.detail ? pressedId : current;
    pressedId = "";
    if (id && id === current) moveBack([getMemoNoteById(id)]);
  };
  // 在确认前固定当前分组和搜索命中的范围。
  restoreAll.onclick = () => {
    const rows = refs.memoList.querySelectorAll("[data-note-id]");
    const visible = new Set(Array.from(rows, row => row.dataset.noteId));
    moveBack(state.memoNotes.filter(note => visible.has(note.id)), true);
  };

  function compose() {
    refs.memoForm.hidden = false;
    refs.memoInput.focus();
  }
  $("paperNew").onclick = $("paperStart").onclick = compose;
  refs.memoInput.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing) {
      refs.memoInput.value = "";
      $("paperNew").focus();
    }
  });
  refs.memoInput.addEventListener("blur", () => { refs.memoForm.hidden = true; });
  function created(id) {
    if (current !== id || document.activeElement !== refs.memoInput || refs.memoInput.value) return;
    refs.memoForm.hidden = true;
    select(id);
    editText();
  }

  // 仅预览区强调分段的小标题。编辑、搜索和导出始终使用同一份纯文本。
  function preview() {
    const lines = detail.value.split("\n");
    const content = document.createDocumentFragment();
    lines.forEach((line, i) => {
      const heading = (!i || !lines[i - 1].trim()) && lines[i + 1]?.trim()
        && /^(?:#{1,3} .+|[\u3400-\u9fffA-Za-z]{2,10}[：:]?)$/.test(line);
      const part = document.createElement(heading ? "h3" : "div");
      if (/^\d+[.、]\s*/.test(line) && !/^\d+[.、]\s*/.test(lines[i - 1])) part.className = "list-start";
      part.textContent = heading ? line.replace(/^#{1,3} /, "") : line;
      content.append(part);
    });
    read.replaceChildren(content);
    read.classList.toggle("blank", !detail.value);
    if (!detail.value) read.textContent = "添加详情…";
    detail.hidden = true;
    read.hidden = false;
  }
  function editText() {
    const scroll = read.scrollTop;
    read.hidden = true;
    detail.hidden = false;
    detail.focus();
    detail.scrollTop = scroll;
  }
  read.onclick = event => {
    // 根据点击行定位到纯文本中的同一位置，长文切换编辑时不跳回开头。
    const row = event.target.closest("#paperRead > *");
    let offset = detail.value.length;
    if (row) {
      const index = Array.from(read.children).indexOf(row);
      const lines = detail.value.split("\n");
      const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
      const column = range && row.contains(range.startContainer) ? range.startOffset : row.textContent.length;
      offset = lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0)
        + lines[index].length - row.textContent.length + column;
    }
    editText();
    detail.setSelectionRange(offset, offset);
  };
  read.onkeydown = event => {
    if (["Enter", " "].includes(event.key)) {
      event.preventDefault();
      editText();
    }
  };
  function sizeTitle() {
    if (!title.clientWidth) return;
    title.style.height = "auto";
    title.style.height = title.scrollHeight + "px";
  }
  new ResizeObserver(sizeTitle).observe($("paperEditor"));

  let composing = null;
  let closing = false;
  function indicate() {
    updateActions();
    const draft = drafts.get(current);
    const typing = composing || (document.activeElement === title && !title.value.trim());
    status.hidden = !current;
    status.classList.toggle("failed", !!draft?.error);
    status.classList.toggle("saved", !draft && !typing);
    status.disabled = !draft?.error;
    status.textContent = draft?.error ? "保存失败，重试" : typing ? "编辑中" : draft ? "保存中…" : "已保存";
    status.title = draft?.error || "";
  }

  function change(field, value, immediate = false) {
    if (!current) return;
    const id = current;
    const draft = drafts.get(id) || { patch: {} };
    drafts.set(id, draft);
    draft.patch[field] = value;
    draft.error = "";
    clearTimeout(draft.timer);
    draft.timer = setTimeout(() => flush(id), immediate ? 0 : 380);
    indicate();
  }

  // 同一条只允许一个在途写入。切换和关闭复用同一个 Promise，等后续输入也写完。
  function flush(id) {
    const draft = drafts.get(id);
    if (!draft) return;
    clearTimeout(draft.timer);
    if (!draft.running) draft.running = save(id, draft);
    return draft.running;
  }
  async function save(id, draft) {
    draft.error = "";
    indicate();
    while (Object.keys(draft.patch).length) {
      const patch = draft.patch;
      draft.saving = patch;
      draft.patch = {};
      try {
        const saved = await api.memo.updateNote(id, patch);
        // 写入已确认，即使重新读取列表失败，也不能用旧值覆盖编辑器或重放写入。
        const note = getMemoNoteById(id);
        if (note) {
          for (const key of Object.keys(patch)) note[key] = saved[key];
          note.updatedAt = saved.updatedAt;
          note.content = saved.content;
        }
      } catch (error) {
        draft.patch = { ...patch, ...draft.patch };
        draft.error = error.message;
        setToast("备忘未保存：" + error.message, true);
        break;
      } finally {
        draft.saving = null;
      }
      try {
        await loadMemo();
      } catch (error) {
        setToast("备忘已保存，刷新列表失败：" + error.message, true);
      }
    }
    draft.running = null;
    clearTimeout(draft.timer);
    if (!draft.error) drafts.delete(id);
    renderMemo();
    indicate();
  }
  status.onclick = () => flush(current);

  // WebKit 确认候选词时最后一次 input 仍可能标为组合中，必须显式监听 compositionend。
  // 记录已收取的值，兼容随后又触发普通 input 的输入法，失焦时再对照一次。
  function bindEditor(input, field) {
    let captured;
    function capture() {
      if (captured === input.value) {
        indicate();
        return;
      }
      if (input === title && !input.value.trim()) {
        indicate();
        return;
      }
      captured = input.value;
      change(field, captured);
    }
    input.onfocus = () => { captured = input.value; };
    input.addEventListener("compositionstart", () => {
      composing = input;
      indicate();
    });
    input.addEventListener("compositionend", () => {
      if (composing !== input) return;
      composing = null;
      capture();
      indicate();
    });
    input.oninput = event => {
      if (input === title) sizeTitle();
      if (!event.isComposing && composing !== input) capture();
    };
    input.onblur = () => {
      if (composing === input) composing = null;
      // 清空标题只是一种编辑中间态。离开时还原最后有效标题，详情仍可独立保存。
      if (input === title && !title.value.trim()) {
        title.value = captured;
        sizeTitle();
        setToast("标题不能为空，已保留原标题", true);
      }
      capture();
      if (input === detail) {
        const scroll = detail.scrollTop;
        preview();
        read.scrollTop = scroll;
      }
      flush(current);
      indicate();
    };
  }
  bindEditor(title, "title");
  bindEditor(detail, "detail");
  window.addEventListener("blur", () => {
    if (!drafts.get(current)?.error) flush(current);
  });
  // Tauri 会等待回调返回后才销毁窗口。写入失败或仍有输入时留在原窗口供重试。
  window.__TAURI__.window.getCurrentWindow().onCloseRequested(async event => {
    if (closing) return event.preventDefault();
    closing = true;
    try {
      if (paper.contains(document.activeElement)) document.activeElement.blur();
      await Promise.all(Array.from(drafts.keys(), flush));
      if (drafts.size || composing) {
        event.preventDefault();
        setToast("仍有备忘未保存，请重试后再关闭", true);
      }
    } catch (error) {
      event.preventDefault();
      setToast("关闭前保存失败：" + error.message, true);
    } finally {
      closing = false;
    }
  });
  title.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      editText();
    }
  };
  detail.onkeydown = event => {
    if (event.key === "Escape" && !event.isComposing) detail.blur();
  };
  group.onchange = () => {
    change("groupId", group.value, true);
    paintGroup();
  };
  function paintGroup() {
    $("paperGroupName").textContent = group.selectedOptions[0]?.textContent || "未分组";
    group.parentElement.querySelector(".group-dot").style.backgroundColor = ink(state.memoGroups.find(g => g.id === group.value));
  }
  $("paperDueLabel").onclick = () => {
    const open = date.hidden;
    closePanels();
    show(date, $("paperDueLabel"), open);
    if (open) {
      const draft = drafts.get(current);
      due.value = toDateTimeLocalValue({ ...getMemoNoteById(current), ...draft?.saving, ...draft?.patch }.dueAt);
      due.focus();
    }
  };
  $("paperClear").onclick = () => { due.value = ""; $("paperApply").click(); };
  $("paperApply").onclick = () => {
    if (!due.reportValidity()) return;
    const value = parseDateTimeLocalValue(due.value);
    closePanels();
    $("paperDueLabel").focus();
    if (drafts.has(current) || value !== getMemoNoteById(current).dueAt) change("dueAt", value, true);
    $("paperDueLabel").textContent = relative(value);
  };
  due.onkeydown = event => { if (event.key === "Enter") $("paperApply").click(); };
  for (const [id, action] of [["paperDelete", deleteMemoNote], ["paperCheck", toggleMemoNote]]) {
    const button = $(id);
    button.onclick = async () => {
      closePanels();
      const note = getMemoNoteById(current);
      button.disabled = true;
      try {
        await action(note);
        if (id === "paperDelete" && !getMemoNoteById(note.id)) {
          clearTimeout(drafts.get(note.id)?.timer);
          drafts.delete(note.id);
        }
      } catch (error) {
        setToast("操作失败：" + error.message, true);
      } finally {
        button.disabled = false;
      }
    };
  }

  function select(id) {
    state.selectedMemoId = id;
    sync();
    refs.memoList.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
    if (current === id) setDrawer(true);
  }
  function sync() {
    const filter = $("paperFilter");
    filter.hidden = state.memoGroupId === "all";
    filter.textContent = (state.memoGroups.find(g => g.id === state.memoGroupId)?.name || "未分组") + " · 清除筛选";
    const rows = refs.memoList.querySelectorAll("[data-note-id]");
    // 自动保存可能使搜索词不再命中，或将延期任务移回待办。编辑过程中保留原编号，
    // 直到离开编辑器或显式选择其他任务，避免把后半段输入写给下一条。
    const match = Array.from(rows).find(row => row.dataset.noteId === state.selectedMemoId);
    const editing = document.activeElement === title || document.activeElement === detail;
    const pinned = !match && editing && current && current === state.selectedMemoId && getMemoNoteById(current);
    const selected = pinned ? null : match || rows[0];
    const id = pinned ? current : selected?.dataset.noteId || "";
    const changed = current !== id;
    if (changed) {
      // 先按原编号提交输入，再换右栏，防止来自刘海的打开事件把草稿写入下一条。
      if (current && $("paperEditor").contains(document.activeElement)) document.activeElement.blur();
      closePanels();
      // 当前任务完成、移出筛选范围或被删除时，抽屉不能自动切到下一条。
      if (!shade.hidden) setDrawer(false);
      current = id;
    }
    state.selectedMemoId = id;
    rows.forEach(row => {
      row.classList.toggle("is-selected", row === selected);
      row.setAttribute("aria-current", String(row === selected));
    });
    $("paperEditor").hidden = $("paperDelete").hidden = $("paperStamp").hidden = !id;
    $("paperBlank").hidden = !!id;
    indicate();
    if (!id) {
      $("paperBlank").querySelector("strong").textContent = state.memoSearch ? "没有匹配的备忘" : "暂无选中的备忘";
      return;
    }
    const note = getMemoNoteById(id);
    const draft = drafts.get(id);
    if (changed || !draft) {
      const value = { ...note, ...draft?.saving, ...draft?.patch };
      if (changed || document.activeElement !== title) title.value = value.title ?? getMemoTitle(note);
      sizeTitle();
      if (changed || (detail.hidden && detail.value !== getMemoDetail(value))) {
        detail.value = getMemoDetail(value);
        preview();
        read.scrollTop = 0;
      }
      group.replaceChildren(new Option("未分组", ""), ...state.memoGroups.map(g => new Option(g.name, g.id)));
      group.value = value.groupId || "";
      paintGroup();
      $("paperDueLabel").textContent = relative(value.dueAt);
      $("paperDueLabel").classList.toggle("overdue", isMemoOverdue(value));
    }
    const check = $("paperCheck");
    check.setAttribute("aria-label", note.completed ? "恢复待办" : "标记完成");
    check.setAttribute("aria-pressed", String(note.completed));
    const stamp = $("paperStamp");
    stamp.textContent = "更新于" + relative(note.updatedAt);
    stamp.title = [["创建", note.createdAt], ["更新", note.updatedAt], ["完成", note.completedAt],
      ["截止", note.dueAt], ["提醒", note.deadlineNotifiedAt]].filter(([, t]) => t)
      .map(([label, time]) => label + " " + formatTime(time)).join("\n");
  }
  return { select, sync, metadata, created, applyFont, restoreButton };
};
