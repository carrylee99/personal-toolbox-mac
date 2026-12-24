(function (root) {
  "use strict";
  const dayMs = 24 * 60 * 60 * 1000;

  function validDelayDays(days) {
    return Number.isInteger(days) && days > 0 && Number.isSafeInteger(days * dayMs);
  }

  // 旧配置沿用 7 个完整的 24 小时。关掉时只取消分类，不修改备忘的更新时间。
  function autoDelay(rule) {
    return { enabled: rule?.enabled !== false, days: validDelayDays(rule?.days) ? rule.days : 7 };
  }

  function updatedTime(note) {
    const value = Number(note && (note.updatedAt || note.createdAt));
    return Number.isFinite(value) ? value : 0;
  }

  function isDelayed(note, now = Date.now(), rule) {
    // 未到截止时间的待办一直保留。到期后仍按上次更新时间判断，不从截止时刻重新计时。
    if (rule?.enabled === false || note?.dueAt > now) return false;
    const updatedAt = updatedTime(note);
    return Boolean(note && !note.completed && updatedAt > 0 && now - updatedAt >= autoDelay(rule).days * dayMs);
  }

  function pendingNotes(notes, now = Date.now(), rule) {
    return notes.filter((note) => !note.completed && !isDelayed(note, now, rule))
      .sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));
  }

  const utils = { updatedTime, isDelayed, pendingNotes, autoDelay, validDelayDays };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = utils;
  } else {
    root.memoUtils = utils;
  }
})(typeof window === "undefined" ? globalThis : window);
