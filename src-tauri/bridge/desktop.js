import { call } from "./files.js";
import { SmokeStore } from "../../electron/data/smoke-store.js";
import { MemoStore } from "../../electron/data/memo-store.js";
import { TimeRuleStore } from "../../electron/data/time-rule-store.js";
import { ConfigStore } from "../../electron/data/config-store.js";
import { DailyPoemService } from "../../electron/data/daily-poem-service.js";
import { compareTextDiff } from "../../electron/data/text-diff.js";

const vault = { getVaultPath: async () => "/vault" };
const smoke = new SmokeStore(vault);
const rules = new TimeRuleStore(vault);
const poem = new DailyPoemService({ cachePath: "/cache/poems.json", fetchText: url => call("poem:fetch", url) });
const listeners = new Map();
const pending = new Set();
let queue = Promise.resolve();

// 远端正文偶尔比目录先超时。离线内容不写入网络缓存，下一次进入仍优先请求原来源。
function offlinePoem(dateKey, previousTitle) {
  const poems = [
    ["鹿柴", "王维", "空山不见人，但闻人语响。\n返景入深林，复照青苔上。"],
    ["登鹳雀楼", "王之涣", "白日依山尽，黄河入海流。\n欲穷千里目，更上一层楼。"],
    ["江雪", "柳宗元", "千山鸟飞绝，万径人踪灭。\n孤舟蓑笠翁，独钓寒江雪。"],
    ["春晓", "孟浩然", "春眠不觉晓，处处闻啼鸟。\n夜来风雨声，花落知多少。"]
  ];
  const day = Math.floor(Date.parse(dateKey) / 86400000);
  const previous = poems.findIndex(([title]) => title === previousTitle);
  const [title, author, content] = poems[(previous < 0 ? Math.abs(day || 0) : previous + 1) % poems.length];
  return { dateKey, title, author, content, offline: true };
}

async function settings(patch) {
  // 复用设置校验，最终保存由 Rust 合并当前的后台推送进度。
  const config = new ConfigStore({ getPath: () => "/vault" });
  config.readConfig = () => call("config:get");
  config.writeConfig = value => call("config:setMemoSettings", value.memo);
  return config.setMemoSettings(patch);
}

async function fileAction(op) {
  const markdown = op.startsWith("smoke:");
  const reading = op.includes(":import");
  if (markdown && reading) {
    const file = await call("dialog:markdown");
    if (!file) {
      return { canceled: true };
    }
    return smoke.importRunPlan(file);
  }
  if (markdown) {
    const summary = await smoke.exportCurrentVersion("/export/summary.md");
    const filePath = await call("dialog:exportMarkdown", summary.versionName);
    return filePath ? { ...summary, filePath } : { canceled: true };
  }
  const memos = new MemoStore(vault);
  // 导入沿用原版本的分组映射。写入时检查快照，防止覆盖别的窗口刚保存的任务。
  const snapshot = await call("memo:snapshot");
  memos.readStore = async () => JSON.parse(JSON.stringify(snapshot));
  memos.saveStore = data => call("memo:replace", snapshot, data);
  if (reading) {
    const file = await call("dialog:json");
    return file ? memos.importNotes(file) : { canceled: true };
  }
  const sample = op === "memo:saveImportSample";
  const summary = sample ? await memos.writeImportSample("/export/memo.json")
    : await memos.exportNotes("/export/memo.json");
  const filePath = await call("dialog:exportJson", sample);
  return filePath ? { ...summary, filePath } : { canceled: true };
}

async function route(op, ...args) {
  switch (op) {
    case "memo:ready":
    case "notch:ready":
      await Promise.all(pending);
      return call(op);
    case "config:setMemoSettings":
      return settings(args[0]);
    case "quickMemo:loadTimeRules":
      return rules.loadRules();
    case "quickMemo:recordUnknownTime":
      return rules.record(args[0]);
    case "quickMemo:createNote": {
      const [payload, learning] = args;
      const note = await call("memo:createNote", payload);
      // 任务已落盘，规则写入失败不能导致用户重复提交。
      try {
        if (learning?.expressions?.length) {
          await rules.learn({ ...learning, dueAt: note.dueAt });
        }
        return { note, learningError: false };
      } catch {
        return { note, learningError: true };
      }
    }
    case "textDiff:compare":
      return compareTextDiff(args[0]);
    case "poem:getDaily":
      return poem.getDailyPoem(args[0], args[1]).catch(() => offlinePoem(args[0], args[1]));
    case "memo:importNotes":
    case "memo:exportNotes":
    case "memo:saveImportSample":
    case "smoke:importRunPlan":
    case "smoke:exportCurrentVersion":
      return fileAction(op);
    default:
      if (op.startsWith("smoke:")) {
        return smoke[op.slice(6)](...args);
      }
      return call(op, ...args);
  }
}

export const contextBridge = { exposeInMainWorld: (name, api) => { window[name] = api; } };
export const ipcRenderer = {
  invoke(op, ...args) {
    if (!/^(smoke:|config:set|config:select|quickMemo:(createNote|record|load)|memo:(import|export|saveImport))/.test(op)) {
      return route(op, ...args);
    }
    const result = queue.then(() => route(op, ...args));
    queue = result.catch(() => {});
    return result;
  },
  on(channel, fn) {
    const ready = window.__TAURI__.event.listen(channel, event => fn(null, event.payload));
    listeners.set(fn, ready);
    pending.add(ready);
    ready.then(() => pending.delete(ready));
  },
  removeListener(channel, fn) {
    listeners.get(fn)?.then(unlisten => unlisten());
    listeners.delete(fn);
  }
};
