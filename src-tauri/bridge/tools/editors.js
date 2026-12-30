import { parseTree } from "jsonc-parser";
import { compareTextDiff } from "../../../electron/data/text-diff.js";
import { text, ib, btn, icon } from "./ui.js";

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
function format(raw, compact, output) {
  const errors = [];
  const tree = parseTree(raw, errors, {disallowComments:true, allowTrailingComma:false});
  if (errors.length || !tree) {
    const lines = raw.slice(0,errors[0]?.offset || 0).split("\n");
    throw Error(`JSON 格式错误 · 第 ${lines.length} 行，第 ${lines.at(-1).length+1} 列`);
  }
  const literal = node => raw.slice(node.offset,node.offset+node.length);
  const parts = [];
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
    parts.push(end,comma);
  }
  visit(tree,0,output,"","");
  const result = parts.join("");
  if (!visual) output.textContent = result;
  return result;
}

export function jsonView({el,status,copy,tips}) {
  const [input,out] = pair(el, btn("格式化","pretty")+btn("压缩","compact")+btn("转义","escape")+btn("反转义","unescape")+
    '<input type="search" aria-label="查找结果" placeholder="查找结果" maxlength="100">',"JSON 原文","粘贴或输入 JSON");
  const search = el.querySelector("input");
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
    el.querySelectorAll(".bar button").forEach(b => b.setAttribute("aria-pressed",b.dataset.do === mode));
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
      status((mode === "pretty" || mode === "compact" ? "✓  JSON 有效　" : "") + result.length + " 字符");
      highlight();
    } catch (error) {
      out.replaceChildren();
      status(mode === "unescape" ? "无法反转义，请检查字符串" : error instanceof RangeError ? "嵌套过深" : error.message);
    }
  }
  input.oninput = search.oninput = () => { index = 0; render(); };
  search.onkeydown = event => { if (event.key === "Enter" && !event.isComposing) { index++; highlight(); } };
  el.onclick = event => {
    const action = event.target.closest("button")?.dataset.do;
    if (!action) return;
    if (action === "copy") return copy(result);
    if (action === "clear") { input.value = search.value = ""; input.focus(); }
    else mode = action;
    render();
  };
  return {show(){ tips.textContent = "查找时按 ↵ 跳到下一处"; render(); input.focus(); }};
}

const two = value => String(value).padStart(2,"0");
function localDate(ms, utc = false) {
  const d = new Date(ms);
  const part = key => two(d["get"+(utc?"UTC":"")+key]());
  return part("FullYear").padStart(4,"0")+"-"+two(Number(part("Month"))+1)+"-"+part("Date")+"T"+
    part("Hours")+":"+part("Minutes")+":"+part("Seconds")+"."+part("Milliseconds").padStart(3,"0");
}

export function timeView({el, status, copy}) {
  el.innerHTML = `<div class="editor time">
    <div class="bar">时间戳
      <select aria-label="单位"><option value="auto">自动识别</option><option value="s">秒</option><option value="ms">毫秒</option></select>
      <select aria-label="时区"><option value="local">本地 · ${Intl.DateTimeFormat().resolvedOptions().timeZone}</option><option value="utc">UTC</option></select>
      ${btn(icon("refresh")+"当前时间","now")}</div>
    <input aria-label="时间戳" type="text" inputmode="numeric" placeholder="输入秒或毫秒时间戳" spellcheck="false">
    <label>日期与时间<input aria-label="日期与时间" type="datetime-local" step="0.001"></label>
    <div class="output"></div></div>`;
  const [unit,zone] = el.querySelectorAll("select");
  const [stamp, date] = el.querySelectorAll("input");
  const out = el.querySelector(".output");
  function convert(fromDate=false) {
    out.replaceChildren();
    const utc = zone.value === "utc";
    const value = stamp.value.trim();
    const seconds = unit.value === "s" || (unit.value === "auto" && (value.includes(".") || value.replace(/^-/,"").length <= 10));
    const ms = fromDate ? (date.value ? Date.parse(date.value+(utc?"Z":"")) : NaN)
      : /^-?\d+(?:\.\d{1,3})?$/.test(value) && (seconds || !value.includes(".")) ? Math.round(Number(value)*(seconds?1000:1)) : NaN;
    if (!Number.isFinite(ms) || ms < -62135596800000 || ms > 253402300799999) {
      if (fromDate) stamp.value = ""; else date.value = "";
      return status("请输入有效的时间戳或日期");
    }
    if (fromDate) {
      stamp.value = String(unit.value === "s" ? ms/1000 : ms);
      if (unit.value === "auto") unit.value = "ms";
    } else date.value = localDate(ms,utc);
    const rows = [["秒",String(ms/1000)],["毫秒",String(ms)],["本地时间",localDate(ms).replace("T"," ")],["UTC",new Date(ms).toISOString()]];
    for (const [label,result] of rows) {
      const row = text("div","","head");
      row.append(text("span",label), text("code",result));
      row.insertAdjacentHTML("beforeend",ib("copy","复制"+label,"copy"));
      row.lastChild.onclick = () => copy(result);
      out.append(row);
    }
    status("当前单位 · "+(unit.value === "s" || (unit.value === "auto" && seconds) ? "秒" : "毫秒"));
  }
  function now() {
    stamp.value = String(Date.now() / (unit.value === "s" ? 1000 : 1));
    convert();
  }
  el.querySelector("button").onclick = now;
  stamp.oninput = unit.onchange = zone.onchange = () => convert();
  date.onchange = () => convert(true);
  now();
  return {show(){ convert(); stamp.focus(); stamp.select(); }};
}

export function jwtView({el,status,copy,tips}) {
  const [input,out] = pair(el,"本地解析 · 未验证签名","JWT","粘贴 JWT，切换工具后清空");
  function decode(segment) {
    if (!/^[a-zA-Z0-9_-]+$/.test(segment)) throw Error();
    const bytes = Uint8Array.from(atob(segment.replace(/-/g,"+").replace(/_/g,"/")), c=>c.charCodeAt(0));
    const raw = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
    return {data, pretty: format(raw,false,document.createDocumentFragment())};
  }
  input.oninput = () => {
    out.textContent = "";
    if (!input.value.trim()) return status("等待输入");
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
      out.textContent = [...dates,"","Header",header.pretty,"","Payload",payload.pretty].join("\n").trim();
      const exp = payload.data.exp;
      status(typeof exp !== "number" ? "无过期时间" : exp*1000 <= Date.now() ? "已过期" : "未到过期时间");
    } catch { status("无法解析，请检查 JWT 格式"); }
  };
  el.querySelector('[data-do="clear"]').onclick = () => { input.value=""; input.oninput(); input.focus(); };
  el.querySelector('[data-do="copy"]').onclick = () => copy(out.textContent);
  return {show(){ tips.textContent = "不联网 · 不保存"; input.oninput(); input.focus(); }};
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
