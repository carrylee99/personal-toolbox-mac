import { calculate } from "./calculate.js";
import { ib, icon, text } from "./ui.js";

const prefix = "developerTools.paper.";
const recent = "developerTools.recent";
const sidebar = "developerTools.history";
const blank = () => ({id:prefix + crypto.randomUUID(), time:Date.now(), lines:[""]});
const read = id => {
  try {
    const record = JSON.parse(localStorage.getItem(id));
    if (record?.id === id && Array.isArray(record.lines) && record.lines.every(s => typeof s === "string")) return record;
  } catch { /* 单张损坏不影响其他稿纸 */ }
};
function dateLabel(ms) {
  const date = new Date(ms), today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate()-1);
  const day = date.toDateString() === today.toDateString() ? "今天" :
    date.toDateString() === yesterday.toDateString() ? "昨天" :
    date.toLocaleDateString("zh-CN", {year:date.getFullYear() === today.getFullYear() ? undefined : "numeric", month:"short",day:"numeric"});
  return day + " " + date.toTimeString().slice(0,5);
}

export function paper({el, actions, tips, copy, status, notify}) {
  el.innerHTML = `<div class="calc"></div><aside>
    <div class="head"><span>${icon("history")}历史稿纸</span>${ib("plus","新建稿纸","new")}</div>
    <div class="papers"></div></aside>`;
  const calc = el.firstChild, list = el.querySelector(".papers"), aside = el.querySelector("aside");
  const papers = new Map();
  for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix))) {
    const item = read(key);
    if (item) papers.set(key, item);
  }
  const sorted = () => [...papers.values()].sort((a,b) => b.time-a.time);
  let current = papers.get(localStorage.getItem(recent)) || sorted()[0] || blank();
  let saved = true;
  function history() {
    list.replaceChildren();
    let rows = sorted();
    if (!papers.has(current.id)) rows.unshift(current);
    for (const record of rows) {
      const row = text("div", "", "record");
      row.classList.toggle("selected", record.id === current.id);
      const button = text("button","");
      button.append(text("strong",dateLabel(record.time)), text("small",record.lines.find(s=>s.trim()) || "空白稿纸"));
      button.onclick = () => open(record);
      row.append(button);
      row.insertAdjacentHTML("beforeend",ib("delete","删除稿纸","delete"));
      row.lastChild.onclick = () => {
        const confirm = text("button","确认删除","confirm");
        confirm.onclick = () => {
          localStorage.removeItem(record.id);
          papers.delete(record.id);
          if (record.id === current.id) { saved = true; open(sorted()[0] || blank()); }
          else history();
        };
        row.replaceChildren(confirm, text("button","取消"));
        row.lastChild.onclick = history;
        confirm.focus();
      };
      list.append(row);
    }
  }
  function summary() {
    if (el.hidden) return;
    status(!saved ? "保存失败，请复制公式后释放本地空间" : papers.has(current.id) ? "✓  已自动保存" : "新稿纸");
  }
  function save() {
    // 每张稿纸单独写入，浮窗失焦销毁时不依赖异步防抖或卸载事件。
    try {
      current.time = Date.now();
      localStorage.setItem(current.id, JSON.stringify(current));
      if (localStorage.getItem(recent) !== current.id) localStorage.setItem(recent, current.id);
      papers.set(current.id, current);
      saved = true;
    } catch { saved = false; }
    summary();
    history();
  }
  function open(item) {
    if (!saved && current !== item) return notify("当前稿纸未保存，请先复制公式");
    current = item;
    if (papers.has(item.id)) localStorage.setItem(recent,item.id);
    render();
    focusLine(current.lines.length-1);
  }
  function focusLine(i) {
    const input = calc.children[i].querySelector("input");
    input.focus();
    input.parentElement.scrollIntoView({block:"nearest"});
  }
  function render() {
    calc.replaceChildren();
    current.lines.forEach((formula,index) => {
      const row = text("div","","entry");
      row.innerHTML = `<input type="text" maxlength="512" spellcheck="false" placeholder="输入计算公式…" aria-label="第 ${index+1} 行公式"><div class="answer"></div>`;
      const input = row.firstChild, answer = row.lastChild;
      input.value = formula;
      function compute() {
        row.classList.toggle("empty", !input.value.trim());
        answer.replaceChildren(text("em","="));
        if (!input.value.trim()) return false;
        try {
          const raw = calculate(input.value);
          const shown = /e/i.test(raw) ? raw : raw.replace(/^-?\d+/, part => part.replace(/\B(?=(\d{3})+(?!\d))/g,","));
          const result = text("button",shown,"result");
          result.title = "复制 " + raw;
          answer.append(result);
          result.onclick = () => copy(raw);
          const last = index === current.lines.length-1;
          answer.insertAdjacentHTML("beforeend", last ? ib("enter","添加到稿纸","enter") : ib("copy","复制结果","copy"));
          answer.lastChild.onclick = last ? advance : result.onclick;
          return true;
        } catch (error) {
          answer.append(text("span",error.message,"bad"));
          return false;
        }
      }
      function advance() {
        if (!compute()) return;
        if (index === current.lines.length-1) { current.lines.push(""); save(); render(); }
        focusLine(index+1);
      }
      input.oninput = () => { current.lines[index] = input.value; compute(); save(); };
      input.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          advance();
        } else if (event.key === "Backspace" && !input.value && current.lines.length > 1) {
          event.preventDefault();
          current.lines.splice(index,1);
          save(); render(); focusLine(Math.max(index-1,0));
        }
      };
      compute();
      calc.append(row);
    });
    history();
    summary();
  }
  // 只同步计算稿纸。其他工具的原文从不写入本地存储。
  function sync(event) {
    const key = event.key;
    if (!key?.startsWith(prefix)) return;
    const record = read(key);
    if (record) papers.set(key,record); else papers.delete(key);
    if (saved && (current.id === key || (!papers.has(current.id) && record))) {
      current = record || sorted()[0] || blank();
      const line = [...calc.children].findIndex(row => row.matches(":focus-within"));
      render();
      if (line >= 0 && !el.hidden) focusLine(Math.min(line,current.lines.length-1));
    } else history();
  }
  window.addEventListener("storage",sync);
  aside.querySelector("button").onclick = () => open(blank());
  return {
    show() {
      tips.textContent = "点击结果复制　│　↵  下一行";
      actions.insertAdjacentHTML("afterbegin",ib("history","历史稿纸","history"));
      const toggle = actions.firstChild;
      const display = () => {
        aside.hidden = localStorage.getItem(sidebar) === "off";
        toggle.setAttribute("aria-pressed", !aside.hidden);
      };
      toggle.onclick = () => { localStorage.setItem(sidebar, aside.hidden ? "on" : "off"); display(); };
      display();
      const last = papers.get(localStorage.getItem(recent));
      if (saved && last && papers.has(current.id)) current = last;
      render();
      focusLine(current.lines.length-1);
    },
    dispose() { window.removeEventListener("storage",sync); }
  };
}
