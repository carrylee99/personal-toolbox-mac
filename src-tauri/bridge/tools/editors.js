import { parseTree } from "jsonc-parser";
import { compareTextDiff } from "../../../electron/data/text-diff.js";
import { text, ib, btn } from "./ui.js";

function pair(el, controls, title, placeholder) {
  el.innerHTML = `<div class="editor">
    <div class="bar">${controls}${btn("清空","clear")}</div>
    <div class="duo">
      <div class="pane"><div class="head">${title}</div>
        <textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="${title}" placeholder="${placeholder}"></textarea>
      </div>
      <div class="pane"><div class="head"><span>结果</span>${ib("copy","复制结果","copy")}</div><pre></pre></div>
    </div></div>`;
  return [el.querySelector("textarea"),el.querySelector("pre")];
}

// 从语法树的原始区间取值，保留长整型 ID、指数写法、转义和重复键。
function parseJson(raw) {
  const errors = [];
  const tree = parseTree(raw, errors, {disallowComments:true, allowTrailingComma:false});
  if (errors.length || !tree) {
    const lines = raw.slice(0,errors[0]?.offset || 0).split("\n");
    throw Error(`JSON 格式错误 · 第 ${lines.length} 行，第 ${lines.at(-1).length+1} 列`);
  }
  return tree;
}

function format(raw, compact, output) {
  const tree = parseJson(raw);
  const literal = node => raw.slice(node.offset,node.offset+node.length);
  const parts = [];
  let lineNo = 0;
  const visual = !compact && raw.length < 100000;
  function visit(node, level, parent, label, comma) {
    if (level > 160) throw Error("嵌套过深");
    const pad = compact ? "" : "  ".repeat(level);
    const sep = label ? label + (compact ? ":" : ": ") : "";
    const object = node.type === "object";
    if (!node.children?.length) {
      parts.push(pad,sep,literal(node),comma);
      if (visual) {
        const line = text("div",sep);
        line.dataset.line = ++lineNo;
        line.append(text("span", literal(node),node.type),comma);
        parent.append(line);
      }
      return;
    }
    const start = object ? "{" : "[", end = object ? "}" : "]";
    parts.push(pad,sep,start);
    let children;
    if (visual) {
      const group = text("details","");
      children = text("div","","children");
      group.open = true;
      const summary = text("summary",sep+start);
      summary.dataset.line = ++lineNo;
      summary.append(text("span"," … "+end+comma,"folded"));
      group.append(summary,children,text("div",end+comma));
      parent.append(group);
    }
    node.children.forEach((child,i) => {
      if (!compact) parts.push("\n");
      visit(object ? child.children[1] : child, level+1, children,
        object ? literal(child.children[0]) : "", i+1 < node.children.length ? "," : "");
    });
    if (!compact) parts.push("\n",pad);
    if (visual) children.nextElementSibling.dataset.line = ++lineNo;
    parts.push(end,comma);
  }
  visit(tree,0,output,"","");
  const result = parts.join("");
  if (!visual) output.textContent = result;
  return result;
}

export function jsonView({el,status,copy,tips}) {
  el.className = "json";
  el.innerHTML = `<textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"
    aria-label="JSON 原文" placeholder="粘贴或输入 JSON"></textarea>
    <pre tabindex="0" aria-label="JSON 结果" hidden></pre>`;
  const toolbar = document.createElement("div");
  toolbar.className = "j-actions";
  toolbar.innerHTML = btn("编辑原文","edit") + btn("格式化","pretty") + btn("压缩","compact") +
    btn("转义","escape") + btn("反转义","unescape") +
    '<input type="search" aria-label="查找结果" placeholder="查找结果" maxlength="100">' +
    ib("copy","复制结果","copy") + btn("清空","clear");
  const input = el.querySelector("textarea"), out = el.querySelector("pre");
  const search = toolbar.querySelector("input");
  const editButton = toolbar.querySelector("[data-do=edit]");
  function editing(on) {
    input.hidden = !on;
    out.hidden = editButton.disabled = on;
    tips.textContent = on ? "粘贴自动格式化 · ⌘ ↵ 格式化" : "双击编辑原文 · 查找时按 ↵ 跳到下一处";
  }
  let mode = "pretty", result = "", index = 0;
  function highlight() {
    const query = search.value;
    if (!query || !result) return;
    const matches = [];
    let start = 0, offset;
    out.replaceChildren();
    while ((offset = result.indexOf(query,start)) !== -1 && matches.length < 2000) {
      const mark = text("mark",query);
      out.append(result.slice(start,offset),mark);
      matches.push(mark);
      start = offset+query.length;
    }
    out.append(result.slice(start));
    index %= matches.length || 1;
    if (matches.length) {
      matches[index].className = "hit";
      matches[index].scrollIntoView({block:"nearest"});
    }
    status(matches.length ? `匹配 ${index+1} / ${matches.length}${matches.length===2000 ? "+" : ""}` : "未找到匹配项");
  }
  function render() {
    const raw = input.value;
    editing(true);
    toolbar.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed",b.dataset.do === mode));
    result = "";
    out.replaceChildren();
    if (!raw.trim()) return status("等待输入");
    try {
      if (mode === "escape") {
        out.textContent = result = JSON.stringify(raw);
      } else if (mode === "unescape") {
        const value = JSON.parse(raw.trim().startsWith('"') ? raw : '"' + raw + '"');
        if (typeof value !== "string") throw Error();
        out.textContent = result = value;
      } else result = format(raw,mode==="compact",out);
      editing(false);
      status((mode === "pretty" || mode === "compact" ? "✓  JSON 有效　" : "") + result.length + " 字符");
      highlight();
    } catch (error) {
      out.replaceChildren();
      status(mode === "unescape" ? "无法反转义，请检查字符串" : error instanceof RangeError ? "嵌套过深" : error.message);
    }
  }
  function formatInput(action = "pretty") {
    mode = action;
    index = 0;
    render();
    (out.hidden ? input : out).focus({preventScroll:true});
  }
  input.oninput = event => {
    if (event.inputType === "insertFromPaste") return formatInput();
    if (event.isComposing || !input.value.trim()) return status("正在编辑");
    try {
      parseJson(input.value);
      status("✓  JSON 有效");
    } catch (error) {
      status(error instanceof RangeError ? "嵌套过深" : error.message);
    }
  };
  input.onkeydown = event => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) {
      event.preventDefault();
      formatInput();
    }
  };
  // 在结果页继续粘贴可直接替换原文，不截获搜索框和其他工具的粘贴。
  function paste(event) {
    const target = event.composedPath()[0];
    if (out.hidden || event.defaultPrevented || target.matches?.("input,textarea,[contenteditable]")) return;
    if (target !== document.body && target.getRootNode() !== el.getRootNode()) return;
    const raw = event.clipboardData?.getData("text/plain");
    if (!raw) return;
    event.preventDefault();
    input.value = raw;
    search.value = "";
    formatInput();
  }
  function edit() {
    editing(true);
    status(input.value ? "正在编辑" : "等待输入");
    input.focus();
  }
  out.ondblclick = event => { if (!event.target.closest("summary")) edit(); };
  search.oninput = () => { index = 0; render(); };
  search.onkeydown = event => { if (event.key === "Enter" && !event.isComposing) { index++; highlight(); } };
  toolbar.onclick = event => {
    const action = event.target.closest("button")?.dataset.do;
    if (!action) return;
    if (action === "edit") return edit();
    if (action === "copy") return copy(out.hidden ? input.value : result);
    if (action === "clear") {
      input.value = search.value = result = "";
      return formatInput();
    }
    formatInput(action);
  };
  function hide() { window.removeEventListener("paste", paste); }
  return {
    toolbar, hide, dispose: hide,
    show() {
      window.addEventListener("paste", paste);
      if (out.hidden) edit();
      else {
        editing(false);
        status(result.length + " 字符");
        out.focus({preventScroll:true});
      }
    }
  };
}

const two = value => String(value).padStart(2,"0");
function localDate(ms, utc = false) {
  const d = new Date(ms);
  const part = key => two(d["get"+(utc?"UTC":"")+key]());
  return part("FullYear").padStart(4,"0")+"-"+two(Number(part("Month"))+1)+"-"+part("Date")+"T"+
    part("Hours")+":"+part("Minutes")+":"+part("Seconds")+"."+part("Milliseconds").padStart(3,"0");
}

// 优先取顶层 principal，再按层查找被业务对象包裹的同名字段。
// 截取原始 JSON 片段，避免重新序列化时改变长整型 ID。
function principalText(raw) {
  const queue = [parseTree(raw)];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    if (node.type !== "object") continue;
    for (const property of node.children) {
      const [key,value] = property.children;
      if (value.type !== "object") continue;
      if (key.value === "principal") {
        return format(raw.slice(value.offset,value.offset+value.length),false,document.createDocumentFragment());
      }
      queue.push(value);
    }
  }
  return "";
}

export function jwtView({el,status,copy,tips,floating}) {
  const [input,out] = pair(el,"本地解析 · 未验证签名","JWT",floating ? "粘贴 JWT" : "粘贴 JWT，切换工具后清空");
  const title = out.previousElementSibling.querySelector("span");
  title.className = "jwt-views";
  title.innerHTML = btn("principal","principal","") + btn("完整结果","full","");
  const [principalButton,fullButton] = title.children;
  let principal = "", full = "", expiry;
  function render(detail) {
    principalButton.hidden = !principal;
    principalButton.setAttribute("aria-pressed",String(detail));
    fullButton.setAttribute("aria-pressed",String(!detail));
    out.classList.toggle("jwt-principal",detail);
    out.textContent = detail ? principal : full;
    out.scrollTop = 0;
  }
  principalButton.onclick = () => render(true);
  fullButton.onclick = () => render(false);
  function updateStatus() {
    if (el.hidden || document.hidden) return;
    if (!input.value.trim()) return status("等待输入");
    if (!full) return status("无法解析，请检查 JWT 格式");
    status(typeof expiry !== "number" ? "无过期时间" : expiry*1000 <= Date.now() ? "已过期" : "未到过期时间");
  }
  function decode(segment) {
    if (!/^[a-zA-Z0-9_-]+$/.test(segment)) throw Error();
    const bytes = Uint8Array.from(atob(segment.replace(/-/g,"+").replace(/_/g,"/")), c=>c.charCodeAt(0));
    const raw = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
    return {raw, data, pretty: format(raw,false,document.createDocumentFragment())};
  }
  input.oninput = () => {
    full = principal = "";
    expiry = undefined;
    if (!input.value.trim()) { render(false); updateStatus(); return; }
    try {
      const parts = input.value.trim().split(".");
      if (parts.length !== 3) throw Error();
      const header = decode(parts[0]), payload = decode(parts[1]);
      const dates = [];
      for (const [key,label] of [["iat","签发"],["nbf","生效"],["exp","过期"]]) {
        const ms = payload.data[key]*1000;
        if (typeof payload.data[key] === "number" && Number.isFinite(new Date(ms).getTime())) {
          dates.push(label+"  "+localDate(ms).slice(0,19).replace("T"," "));
        }
      }
      principal = principalText(payload.raw);
      full = ["Payload",payload.pretty,"",...dates,"","Header",header.pretty].join("\n");
      expiry = payload.data.exp;
    } catch {
      // 无效输入不显示上一个账号的任何数据。
      full = principal = "";
    }
    render(!!principal);
    updateStatus();
  };
  el.querySelector('[data-do="clear"]').onclick = () => { input.value=""; input.oninput(); input.focus(); };
  el.querySelector('[data-do="copy"]').onclick = () => copy(out.textContent);
  input.oninput();
  document.addEventListener("visibilitychange",updateStatus);
  return {
    show() {
      tips.textContent = floating ? "仅内存保留 · 关闭 2 分钟后清空" : "不联网 · 不保存";
      updateStatus();
      input.focus();
    },
    dispose() { document.removeEventListener("visibilitychange",updateStatus); }
  };
}

export function diffView({el,status,copy}) {
  el.innerHTML = `<div class="editor"><div class="bar">
    <select aria-label="对比粒度"><option value="line">按行</option><option value="word">按词</option><option value="char">按字符</option></select>
    <label><input checked type="checkbox"> 忽略空白</label><label><input checked type="checkbox"> 忽略大小写</label>
    ${btn("交换","swap")}${btn("清空","clear")}${btn("复制统一 diff","copy")}</div>
    <div class="duo">${["原文本","新文本"].map(value=>`<div class="pane diff"><textarea aria-label="${value}" placeholder="${value}" spellcheck="false"></textarea><pre></pre></div>`).join("")}</div></div>`;
  const [left,right] = el.querySelectorAll("textarea");
  const [ignoreWhitespace,ignoreCase] = el.querySelectorAll("input");
  const outputs = el.querySelectorAll("pre");
  let result;
  function render() {
    const mode = el.querySelector("select").value;
    const options = {ignoreWhitespace:ignoreWhitespace.checked,ignoreCase:ignoreCase.checked};
    result = compareTextDiff({left:left.value,right:right.value,mode,options});
    outputs.forEach((out,i) => {
      out.replaceChildren();
      for (const part of result.parts[i?"right":"left"]) out.append(text("span",part.value,part.type));
    });
    status(!left.value && !right.value ? "等待输入" : result.isEqual ? "内容一致" : result.blocks.filter(b=>b.diffIndex).length+" 处差异");
  }
  el.oninput = render;
  el.querySelector('[data-do="swap"]').onclick = () => { [left.value,right.value] = [right.value,left.value]; render(); };
  el.querySelector('[data-do="clear"]').onclick = () => { left.value = right.value = ""; render(); left.focus(); };
  el.querySelector('[data-do="copy"]').onclick = () => copy(result.unifiedText);
  return {show(){render();left.focus();}};
}
