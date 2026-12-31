import { Temporal } from "@js-temporal/polyfill";
import { icon, ib, text } from "./ui.js";

const units = {ns:"纳秒", ms:"毫秒", s:"秒"};
const precision = {ns:0, ms:6, s:9};
const cities = {
  "Asia/Shanghai":"北京", UTC:"协调世界时", "Asia/Hong_Kong":"香港", "Asia/Tokyo":"东京",
  "Asia/Singapore":"新加坡", "Asia/Seoul":"首尔", "Asia/Kolkata":"新德里", "Asia/Dubai":"迪拜",
  "Europe/London":"伦敦", "Europe/Paris":"巴黎", "Europe/Berlin":"柏林",
  "America/New_York":"纽约", "America/Chicago":"芝加哥", "America/Los_Angeles":"洛杉矶",
  "Australia/Sydney":"悉尼", "Pacific/Auckland":"奥克兰"
};

function populateZones(select) {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = new Set([...Object.keys(cities),local,...(Intl.supportedValuesOf?.("timeZone") || [])]);
  for (const zone of zones) {
    const label = cities[zone] || (zone === local ? "本地" : zone);
    const option = new Option(label, zone);
    option.dataset.label = label;
    if (cities[zone] || zone === local) {
      const offset = Temporal.Now.zonedDateTimeISO(zone).offset;
      option.text = label + "（当前 UTC" + offset + "，" + zone + "）";
    }
    select.add(option);
  }
  select.value = "Asia/Shanghai";
}

// 按十进制字符串移动小数点，避免 19 位纳秒经 Number 舍入，也保留负时间戳的符号。
function fromStamp(value, unit, zone) {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[3]?.length || 0) > precision[unit]) throw Error("请输入有效的" + units[unit] + "时间戳");
  const fraction = (match[3] || "").padEnd(precision[unit],"0");
  const ns = BigInt(match[1] + match[2] + fraction);
  const local = Temporal.Instant.fromEpochNanoseconds(ns).toZonedDateTimeISO(zone).toPlainDateTime();
  if (local.year < 1 || local.year > 9999) throw RangeError();
  const digits = 9 - precision[unit] + (match[3]?.length || 0);
  return local.toString({fractionalSecondDigits:digits}).replace("T"," ");
}

function parseDate(value) {
  const iso = value.replaceAll("/", "-");
  if (!/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::[0-5]\d(?:\.\d{1,9})?)?)?$/.test(iso)) throw RangeError();
  const date = Temporal.PlainDateTime.from(iso);
  if (date.year < 1) throw RangeError();
  return date;
}

function fromDate(value, unit, zone) {
  const local = parseDate(value);
  // 夏令时切换时，一段本地时间可能不存在或对应两个瞬间，不静默偏移一小时。
  const instant = local.toZonedDateTime(zone, {disambiguation:"earlier"});
  if (!instant.equals(local.toZonedDateTime(zone, {disambiguation:"later"}))) {
    throw Error("该时间因夏令时跳过或重复，请调整时间");
  }
  const ns = instant.epochNanoseconds;
  const digits = precision[unit];
  if (!digits) return ns.toString();
  const raw = (ns < 0n ? -ns : ns).toString().padStart(digits+1,"0");
  const tail = raw.slice(-digits).replace(/0+$/,"");
  return (ns < 0n ? "-" : "") + raw.slice(0,-digits) + (tail ? "."+tail : "");
}

function calendar(el, field, zone, apply) {
  const dialog = el.querySelector("dialog");
  const days = dialog.querySelector(".days");
  const time = dialog.querySelector("input");
  let day;
  function draw() {
    dialog.querySelector("strong").textContent = day.year + " 年 " + day.month + " 月";
    const first = day.with({day:1});
    const today = Temporal.Now.plainDateISO(zone.value);
    days.replaceChildren();
    for (const name of "一二三四五六日") days.append(text("span",name));
    for (let i=1; i<first.dayOfWeek; i++) days.append(text("span",""));
    for (let i=1; i<=day.daysInMonth; i++) {
      const date = first.with({day:i});
      const button = text("button",i);
      button.setAttribute("aria-label",date.toString());
      button.setAttribute("aria-pressed",String(date.equals(day)));
      if (date.equals(today)) button.className = "today";
      button.onclick = () => { day = date; draw(); days.querySelector("[aria-pressed=true]").focus(); };
      days.append(button);
    }
    dialog.querySelector("[data-do=prev]").disabled = day.year === 1 && day.month === 1;
    dialog.querySelector("[data-do=next]").disabled = day.year === 9999 && day.month === 12;
  }
  function load(date) {
    day = date.toPlainDate();
    time.value = date.toPlainTime().toString({fractionalSecondDigits:9}).replace(/\.?0+$/,"");
    time.setCustomValidity("");
    draw();
  }
  const now = () => Temporal.Now.plainDateTimeISO(zone.value).with({millisecond:0,microsecond:0,nanosecond:0});
  el.querySelector("[data-do=calendar]").onclick = () => {
    try { load(parseDate(field.value.trim())); } catch { load(now()); }
    dialog.showModal();
    days.querySelector("[aria-pressed=true]").focus();
  };
  for (const [key,months] of [["next",1],["prev",-1]]) {
    dialog.querySelector("[data-do="+key+"]").onclick = () => { day = day.add({months}); draw(); };
  }
  dialog.querySelector("[data-do=now]").onclick = () => load(now());
  dialog.querySelector("[data-do=cancel]").onclick = () => dialog.close();
  time.oninput = () => time.setCustomValidity("");
  function confirm() {
    const value = day.toString()+" "+time.value.trim();
    try { parseDate(value); } catch {
      time.setCustomValidity("请输入有效时间，例如 18:30:00");
      time.reportValidity();
      return;
    }
    field.value = value;
    dialog.close();
    apply();
  }
  dialog.querySelector("[data-do=confirm]").onclick = confirm;
  time.onkeydown = event => { if (event.key === "Enter" && !event.isComposing) confirm(); };
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  // Esc 优先关闭日期选择器，避免同时关闭极速工具箱。
  dialog.onkeydown = event => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      dialog.close();
    }
  };
}

export function timeView({el, status, tips, copy}) {
  el.innerHTML = `<div class="timestamp">
    <div class="time-options">
      <div role="group" aria-label="时间戳单位">${Object.entries(units).map(([id,name]) =>
        '<button data-unit="'+id+'">'+name+'</button>').join("")}</div>
      <select aria-label="时区"></select>
    </div>
    <div class="conversion">
      <label for="wall-time"></label>
      <div class="time-pair">
        <div class="time-input"><input id="wall-time" aria-label="日期与时间" placeholder="请选择日期" maxlength="32" spellcheck="false" autocomplete="off">
        ${ib("calendar","选择日期与时间","calendar")}</div>
        <button class="converted" aria-label="复制时间戳"><span></span>${icon("copy")}</button>
      </div>
    </div>
    <div class="conversion">
      <label for="epoch"></label>
      <div class="time-pair">
        <div class="time-input"><input id="epoch" aria-label="时间戳" placeholder="请输入时间戳" maxlength="32" spellcheck="false" autocomplete="off"></div>
        <button class="converted" aria-label="复制日期"><span></span>${icon("copy")}</button>
      </div>
    </div>
    <div class="live-clock"><span></span><div>
      <button class="clock-value" title="复制当前时间戳"></button>
      <button class="clock-toggle"></button>
    </div></div>
    <dialog aria-label="选择日期与时间"><div class="date-picker">
      <div>${ib("prev","上月","prev")}<strong></strong>${ib("next","下月","next")}</div>
      <div class="days"></div>
      <label>时间<input aria-label="选择时间" placeholder="时:分:秒" maxlength="18" spellcheck="false"></label>
      <div><button data-do="now">现在</button><button data-do="cancel">取消</button><button data-do="confirm">确定</button></div>
    </div></dialog>
  </div>`;
  const $ = selector => el.querySelector(selector);
  const zone = $("select"), date = $("#wall-time"), stamp = $("#epoch");
  const clock = $(".clock-value"), toggle = $(".clock-toggle");
  const [timestampResult,dateResult] = el.querySelectorAll(".converted");
  let unit = "ms", manual = false, visible = false, paused = false, time = Date.now(), timer;
  populateZones(zone);

  function convert(input, button, fn) {
    const raw = input.value.trim();
    let result = "", error = "";
    if (raw) {
      try { result = fn(raw,unit,zone.value); }
      catch (e) {
        error = e instanceof RangeError ? (input === date ? "请检查日期与时间" : "时间戳超出日期范围") : e.message;
      }
    }
    input.setAttribute("aria-invalid",String(!!error));
    button.classList.toggle("bad",!!error);
    button.disabled = !result;
    button.querySelector("span").textContent = result || error || "–";
    button.onclick = () => copy(result);
  }
  function refresh() {
    const city = zone.selectedOptions[0].dataset.label;
    $("label[for=wall-time]").textContent = "日期（"+city+"） → 时间戳";
    $("label[for=epoch]").textContent = "时间戳 → （"+city+"）日期";
    for (const btn of el.querySelectorAll("[data-unit]")) btn.setAttribute("aria-pressed",String(btn.dataset.unit===unit));
    convert(date,timestampResult,fromDate);
    convert(stamp,dateResult,fromStamp);
    $(".live-clock > span").textContent = "当前时间戳（"+units[unit]+"）";
    status(unit === "ns" ? "系统时钟精度为毫秒" : "支持直接输入日期与时间");
    tips.textContent = "点击结果复制";
    schedule();
  }
  const digits = document.createTextNode("");
  clock.append(digits);
  function tick() {
    if (!paused) time = Date.now();
    digits.data = unit === "ns" ? String(BigInt(time)*1000000n) : String(unit === "ms" ? time : Math.floor(time/1000));
  }
  // 只有当前可见的时间戳页面需要时钟。暂停时保留同一瞬间，切换单位不重新取时。
  function schedule() {
    clearTimeout(timer);
    if (!visible || document.hidden) return;
    tick();
    // 秒档对齐整秒，避免打开时间靠近秒末时持续慢一拍。
    if (!paused) timer = setTimeout(schedule, unit === "s" ? 1000 - time % 1000 : 100);
  }
  function displayToggle() {
    toggle.innerHTML = paused ? icon("play")+"继续" : icon("pause")+"暂停";
    toggle.classList.toggle("paused",paused);
  }
  toggle.onclick = () => { paused = !paused; displayToggle(); schedule(); };
  // 时钟每 100ms 更新，保留同一个文本节点并复制按下时看到的数字。
  let captured;
  clock.onpointerdown = event => { if (event.button === 0) captured = digits.data; };
  clock.onpointercancel = () => { captured = null; };
  clock.onclick = event => {
    const value = event.detail && captured || digits.data;
    captured = null;
    copy(value);
    tips.textContent = "本次取值  " + value;
  };
  for (const btn of el.querySelectorAll("[data-unit]")) {
    btn.onclick = () => { unit = btn.dataset.unit; manual = true; refresh(); };
  }
  zone.onchange = refresh;
  date.oninput = () => convert(date,timestampResult,fromDate);
  stamp.oninput = () => {
    // 首次按常见位数识别，显式选择后始终按用户指定的单位解释原文。
    const digits = stamp.value.trim().replace(/^[+-]/,"");
    const guess = !manual && /^\d+$/.test(digits) && ({10:"s",13:"ms",19:"ns"})[digits.length];
    if (guess && guess !== unit) { unit = guess; refresh(); }
    else convert(stamp,dateResult,fromStamp);
  };
  displayToggle();
  calendar(el,date,zone,date.oninput);
  function hide() {
    visible = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange",schedule);
    if ($("dialog").open) $("dialog").close();
  }
  return {
    show() {
      visible = true;
      document.addEventListener("visibilitychange",schedule);
      refresh();
      stamp.focus();
      stamp.select();
    },
    hide, dispose:hide
  };
}
