(function () {
  "use strict";

  const bridgeApi = window.toolbox || window.api;
  const bridgeUnavailableMessage = "应用桥接未加载，请重启 App 或重新安装最新版。";
  const api = createSafeBridgeApi(bridgeApi);
  const activeModuleStorageKey = "personalToolbox.activeModule";
  const settingsTabStorageKey = "personalToolbox.settingsTab";
  const memoSubTabStorageKey = "personalToolbox.memoSubTab";
  const memoRecentDoneExpandedStorageKey = "personalToolbox.memoRecentDoneExpanded";
  const memoOlderDoneExpandedStorageKey = "personalToolbox.memoOlderDoneExpanded";
  const validModules = new Set(["dashboard", "memo", "textDiff", "smoke", "settings"]);
  const validSettingsTabs = new Set(["general", "appearance", "shortcuts", "memo", "data"]);
  const validMemoSubTabs = new Set(["all", "delayed", "done"]);
  const validThemes = new Set(["dark", "natural", "classic"]);
  const recentCompletedWindowMs = 3 * 24 * 60 * 60 * 1000;

  function createMissingBridgeApi() {
    const fail = async () => {
      throw new Error(bridgeUnavailableMessage);
    };
    return {
      config: {
        get: fail,
        onChanged: () => () => {},
        setNotchEnabled: fail,
        setNotchHoverDelay: fail,
        setVaultPath: fail,
        setShortcuts: fail,
        setMemoFontSize: fail,
        setTheme: fail,
        setOpenAtLogin: fail,
        setMemoSettings: fail,
        selectVaultPath: fail
      },
      smoke: {
        list: fail,
        importRunPlan: fail,
        exportCurrentVersion: fail,
        saveSettings: fail,
        createVersion: fail,
        updateVersion: fail,
        deleteVersion: fail,
        selectVersion: fail,
        createScene: fail,
        updateScene: fail,
        deleteScene: fail,
        deleteScenes: fail,
        createCase: fail,
        updateCase: fail,
        duplicateCase: fail,
        deleteCase: fail,
        deleteCases: fail,
        selectScene: fail,
        selectCase: fail
      },
      memo: {
        ready: fail,
        onOpenNote: () => () => {},        listNotes: fail,
        listData: fail,
        saveGroup: fail,
        moveGroup: fail,
        deleteGroup: fail,
        createNote: fail,
        restoreDelayed: fail,
        undoRestore: fail,
        updateNote: fail,
        toggleNote: fail,
        deleteNote: fail,
        importNotes: fail,
        exportNotes: fail,
        saveImportSample: fail,
        pushToFeishu: fail,
        testFeishuBot: fail,
        onChanged: () => () => {}
      },
      poem: {
        getDaily: fail
      },
      notch: { toggle: fail },
      textDiff: {
        compare: fail
      }
    };
  }

  function mergeModuleApi(fallbackModule, sourceModule) {
    if (!sourceModule || typeof sourceModule !== "object") {
      return fallbackModule;
    }
    return Object.keys(fallbackModule).reduce((merged, key) => {
      merged[key] = typeof sourceModule[key] === "function" ? sourceModule[key] : fallbackModule[key];
      return merged;
    }, {});
  }

  function createSafeBridgeApi(sourceApi) {
    const fallback = createMissingBridgeApi();
    if (!sourceApi || typeof sourceApi !== "object") {
      return fallback;
    }
    return {
      config: mergeModuleApi(fallback.config, sourceApi.config),
      smoke: mergeModuleApi(fallback.smoke, sourceApi.smoke),
      memo: mergeModuleApi(fallback.memo, sourceApi.memo),
      poem: mergeModuleApi(fallback.poem, sourceApi.poem),
      notch: mergeModuleApi(fallback.notch, sourceApi.notch),
      textDiff: mergeModuleApi(fallback.textDiff, sourceApi.textDiff)
    };
  }

  const features = bridgeApi?.features;
  const enabled = key => !features || features.enabled(state.config, key);
  if (features) validSettingsTabs.add("modules");
  const tools = window.developerTools;
  if (tools) validModules.add("tools");
  const quota = window.aiQuota;
  if (quota) validModules.add("quota");

  function readStoredActiveModule() {
    const stored = window.localStorage.getItem(activeModuleStorageKey);
    return validModules.has(stored) ? stored : "dashboard";
  }

  function readStoredSettingsTab() {
    const stored = window.localStorage.getItem(settingsTabStorageKey);
    return stored === "smoke" ? "data" : (validSettingsTabs.has(stored) ? stored : "general");
  }

  function readStoredMemoSubTab() {
    const stored = window.localStorage.getItem(memoSubTabStorageKey);
    return validMemoSubTabs.has(stored) ? stored : "all";
  }

  const state = {
    activeModule: readStoredActiveModule(),
    config: null,
    smoke: null,
    smokeSearch: "",
    smokeSceneStatusFilters: [],
    selectedSceneIds: [],
    selectedCaseIds: [],
    sceneBulkDeleteMode: false,
    caseBulkDeleteMode: false,
    sidebarCollapsed: window.localStorage.getItem("personalToolbox.sidebarCollapsed") === "true",
    scenesPanelCollapsed: false,
    memoNotes: [],
    memoGroups: [],
    memoGroupId: window.localStorage.getItem("personalToolbox.memoGroupId") ?? "all",
    memoSearch: "",
    memoSubTab: readStoredMemoSubTab(),
    memoCompletedFilter: "all",
    selectedMemoId: "",
    memoDrawerOpen: false,
    memoRecentDoneExpanded: window.localStorage.getItem(memoRecentDoneExpandedStorageKey) !== "false",
    memoOlderDoneExpanded: window.localStorage.getItem(memoOlderDoneExpandedStorageKey) === "true",
    dailyPoem: null,
    dailyPoemDateKey: "",
    dailyPoemLoading: false,
    textDiff: {
      left: "",
      right: "",
      mode: "line",
      view: "split",
      ignoreWhitespace: true,
      ignoreCase: true,
      stripTrailingCr: true,
      result: null,
      loading: false,
      requestId: 0,
      error: "",
      activeDiffIndex: -1
    },
    settingsTab: readStoredSettingsTab()
  };

  const timers = new Map();
  const $ = (id) => document.getElementById(id);

  const refs = {
    appShell: document.querySelector(".app-shell"),
    sidebarToggleButton: $("sidebarToggleButton"),
    vaultLabel: $("vaultLabel"),
    toast: $("toast"),
    dashboardModule: $("dashboardModule"),
    dashboardSummary: $("dashboardSummary"),
    currentTimeText: $("currentTimeText"),
    currentDateText: $("currentDateText"),
    todayTodoTile: $("todayTodoTile"),
    todayTodoCount: $("todayTodoCount"),
    todayTodoSummary: $("todayTodoSummary"),
    dailyPoemTitle: $("dailyPoemTitle"),
    nextPoemButton: $("nextPoemButton"),
    dailyPoemContent: $("dailyPoemContent"),
    dailyPoemSource: $("dailyPoemSource"),
    smokeModule: $("smokeModule"),
    smokeWorkspace: document.querySelector(".smoke-workspace"),
    memoModule: $("memoModule"),
    textDiffModule: $("textDiffModule"),
    textDiffSummary: $("textDiffSummary"),
    textDiffModeSelect: $("textDiffModeSelect"),
    textDiffIgnoreWhitespaceInput: $("textDiffIgnoreWhitespaceInput"),
    textDiffIgnoreCaseInput: $("textDiffIgnoreCaseInput"),
    textDiffStripCrInput: $("textDiffStripCrInput"),
    textDiffAddedCount: $("textDiffAddedCount"),
    textDiffRemovedCount: $("textDiffRemovedCount"),
    textDiffChangedCount: $("textDiffChangedCount"),
    textDiffLeftInput: $("textDiffLeftInput"),
    textDiffRightInput: $("textDiffRightInput"),
    textDiffLeftMeta: $("textDiffLeftMeta"),
    textDiffRightMeta: $("textDiffRightMeta"),
    textDiffResult: $("textDiffResult"),
    textDiffSplitViewButton: $("textDiffSplitViewButton"),
    textDiffUnifiedViewButton: $("textDiffUnifiedViewButton"),
    textDiffPreviousButton: $("textDiffPreviousButton"),
    textDiffNextButton: $("textDiffNextButton"),
    textDiffPosition: $("textDiffPosition"),
    swapTextDiffButton: $("swapTextDiffButton"),
    clearTextDiffButton: $("clearTextDiffButton"),
    copyTextDiffButton: $("copyTextDiffButton"),
    settingsModule: $("settingsModule"),
    smokeSummary: $("smokeSummary"),
    smokeVersionSelect: $("smokeVersionSelect"),
    newVersionButton: $("newVersionButton"),
    renameVersionButton: $("renameVersionButton"),
    deleteVersionButton: $("deleteVersionButton"),
    smokeSearchInput: $("smokeSearchInput"),
    importRunPlanButton: $("importRunPlanButton"),
    exportMarkdownButton: $("exportMarkdownButton"),
    toggleScenesPanelButton: $("toggleScenesPanelButton"),
    newSceneButton: $("newSceneButton"),
    sceneStatusFilterButton: $("sceneStatusFilterButton"),
    sceneStatusFilterMenu: $("sceneStatusFilterMenu"),
    deleteSelectedScenesButton: $("deleteSelectedScenesButton"),
    newCaseButton: $("newCaseButton"),
    deleteSelectedCasesButton: $("deleteSelectedCasesButton"),
    scenesList: $("scenesList"),
    sceneDetail: $("sceneDetail"),
    casesList: $("casesList"),
    caseEditor: $("caseEditor"),
    memoSummary: $("memoSummary"),
    pushMemoFeishuButton: $("pushMemoFeishuButton"),
    memoSearchLabel: $("memoSearchLabel"),
    memoSearchInput: $("memoSearchInput"),
    memoSubTabs: Array.from(document.querySelectorAll("[data-memo-tab]")),
    memoDelayedCount: $("memoDelayedCount"),
    memoForm: $("memoForm"),
    memoInput: $("memoInput"),
    memoListView: $("memoListView"),
    memoList: $("memoList"),
    memoDrawerBackdrop: $("memoDrawerBackdrop"),
    memoDrawer: $("memoDrawer"),
    notchEnabledInput: $("notchEnabledInput"),
    notchHoverDelayInput: $("notchHoverDelayInput"),
    saveNotchHoverDelayButton: $("saveNotchHoverDelayButton"),
    notchHoverDelayStatus: $("notchHoverDelayStatus"),
    previewNotchButton: $("previewNotchButton"),
    notchShortcutInput: $("notchShortcutInput"),
    saveNotchShortcutButton: $("saveNotchShortcutButton"),
    vaultPathInput: $("vaultPathInput"),
    saveVaultPathButton: $("saveVaultPathButton"),
    chooseVaultPathButton: $("chooseVaultPathButton"),
    configDataPathText: $("configDataPathText"),
    vaultRootPathText: $("vaultRootPathText"),
    smokeDataPathText: $("smokeDataPathText"),
    smokeDataPathTextMirror: $("smokeDataPathTextMirror"),
    smokeAutoWriteInput: $("smokeAutoWriteInput"),
    saveSmokeSettingsButton: $("saveSmokeSettingsButton"),
    smokeMarkdownFolderText: $("smokeMarkdownFolderText"),
    memoDataPathText: $("memoDataPathText"),
    memoDataPathTextMirror: $("memoDataPathTextMirror"),
    openAtLoginInput: $("openAtLoginInput"),
    quickMemoEnterToSaveInput: $("quickMemoEnterToSaveInput"),
    quickMemoDateSeparatorInput: $("quickMemoDateSeparatorInput"),
    quickMemoDateSeparatorHelp: $("quickMemoDateSeparatorHelp"),
    quickMemoDateSeparatorStatus: $("quickMemoDateSeparatorStatus"),
    saveQuickMemoDateSeparatorButton: $("saveQuickMemoDateSeparatorButton"),
    resetQuickMemoDateSeparatorButton: $("resetQuickMemoDateSeparatorButton"),
    autoDelayEnabled: $("autoDelayEnabled"),
    autoDelayDays: $("autoDelayDays"),
    autoDelayHint: $("autoDelayHint"),
    deadlineNotifyEnabledInput: $("deadlineNotifyEnabledInput"),
    deadlineNotifyMacosInput: $("deadlineNotifyMacosInput"),
    deadlineNotifyFeishuInput: $("deadlineNotifyFeishuInput"),
    feishuWebhookInput: $("feishuWebhookInput"),
    feishuSecretInput: $("feishuSecretInput"),
    feishuPushScopeSelect: $("feishuPushScopeSelect"),
    feishuPushTimesList: $("feishuPushTimesList"),
    addFeishuPushTimeButton: $("addFeishuPushTimeButton"),
    feishuAutoPushInput: $("feishuAutoPushInput"),
    saveFeishuSettingsButton: $("saveFeishuSettingsButton"),
    testFeishuBotButton: $("testFeishuBotButton"),
    importMemoButton: $("importMemoButton"),
    exportMemoButton: $("exportMemoButton"),
    saveMemoSampleButton: $("saveMemoSampleButton"),
    themeSelect: $("themeSelect"),
    quickMemoShortcutInput: $("quickMemoShortcutInput"),
    openMainShortcutInput: $("openMainShortcutInput"),
    saveOpenMainShortcutButton: $("saveOpenMainShortcutButton"),
    saveQuickMemoShortcutButton: $("saveQuickMemoShortcutButton")
  };

  function cleanText(value) {
    return String(value || "").trim();
  }

  function normalizeTheme(theme) {
    const normalized = String(theme || "").trim();
    return validThemes.has(normalized) ? normalized : "dark";
  }

  function normalizeMemoSettings(settings) {
    const memoSettings = settings || {};
    const feishu = memoSettings.feishu || {};
    const deadlineNotify = memoSettings.deadlineNotify || {};
    const deadlineChannels = deadlineNotify.channels || {};
    const pushScope = feishu.pushScope === "today_created_pending" ? "today_created_pending" : "all_pending";
    const pushTimes = normalizePushTimes(Array.isArray(feishu.pushTimes) && feishu.pushTimes.length ? feishu.pushTimes : [feishu.pushTime || "09:00"]);
    return {
      quickMemoEnterToSave: !memoSettings || memoSettings.quickMemoEnterToSave !== false,
      quickMemoDateSeparator: memoSettings.quickMemoDateSeparator || "---",
      deadlineNotify: {
        enabled: deadlineNotify.enabled === true,
        channels: {
          macos: deadlineChannels.macos !== false,
          feishu: deadlineChannels.feishu === true
        }
      },
      feishu: {
        enabled: feishu.enabled === true,
        webhookUrl: typeof feishu.webhookUrl === "string" ? feishu.webhookUrl : "",
        secret: typeof feishu.secret === "string" ? feishu.secret : "",
        pushScope,
        pushTime: pushTimes[0],
        pushTimes,
        lastPushedDate: typeof feishu.lastPushedDate === "string" ? feishu.lastPushedDate : "",
        lastPushedTimes: Array.isArray(feishu.lastPushedTimes) ? feishu.lastPushedTimes.map(normalizePushTime).filter(Boolean) : []
      }
    };
  }

  function normalizePushTimes(values) {
    const seen = new Set();
    const times = [];
    (Array.isArray(values) ? values : []).forEach((value) => {
      const time = normalizePushTime(value);
      if (time && !seen.has(time)) {
        seen.add(time);
        times.push(time);
      }
    });
    return times.length ? times : ["09:00"];
  }

  function normalizePushTime(value) {
    const time = String(value || "").trim();
    const match = /^(\d{2}):(\d{2})$/.exec(time);
    if (!match) {
      return "";
    }
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return "";
    }
    return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = normalizeTheme(theme);
  }

  function setActiveModule(moduleName) {
    if (!validModules.has(moduleName) || !enabled(moduleName)) {
      return;
    }
    state.activeModule = moduleName;
    window.localStorage.setItem(activeModuleStorageKey, moduleName);
  }

  function setSettingsTab(tabName) {
    if (!validSettingsTabs.has(tabName)) {
      return;
    }
    state.settingsTab = tabName;
    window.localStorage.setItem(settingsTabStorageKey, tabName);
  }

  function setMemoSubTab(tabName) {
    if (!validMemoSubTabs.has(tabName)) {
      return;
    }
    state.memoSubTab = tabName;
    window.localStorage.setItem(memoSubTabStorageKey, tabName);
  }

  function joinVaultPath(relativePath) {
    const root = state.config && state.config.vaultPath ? state.config.vaultPath.replace(/\/+$/g, "") : "";
    const relative = cleanText(relativePath).replace(/^\/+|\/+$/g, "");
    return relative ? root + "/" + relative : root;
  }

  function createId(prefix) {
    return prefix + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function setToast(message, isError) {
    window.clearTimeout(timers.get("toast"));
    refs.toast.textContent = message || "";
    refs.toast.classList.toggle("is-visible", Boolean(message));
    refs.toast.classList.toggle("is-error", Boolean(isError));
    if (message) {
      timers.set("toast", window.setTimeout(() => {
        refs.toast.classList.remove("is-visible", "is-error");
        refs.toast.textContent = "";
      }, 2400));
    }
  }

  function formatImportSummary(summary) {
    if (!summary) {
      return "导入完成";
    }
    return "导入完成：场景 +" +
      summary.createdSceneCount +
      "，Case +" +
      summary.createdCaseCount +
      "，更新 " +
      summary.updatedCaseCount +
      "，跳过 " +
      summary.skippedCaseCount;
  }

  function formatMemoImportSummary(summary) {
    if (!summary) {
      return "导入完成";
    }
    return "导入完成：新增 " +
      summary.createdCount +
      "，更新 " +
      summary.updatedCount +
      "，跳过 " +
      summary.skippedCount;
  }

  function formatTime(value) {
    if (!value) {
      return "";
    }
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(value));
  }

  function normalizeMemoDueAt(value) {
    if (value === null || value === undefined || value === "") {
      return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    const time = date.getTime();
    if (!Number.isFinite(time)) {
      return null;
    }
    return Math.floor(time / 60000) * 60000;
  }

  function toDateTimeLocalValue(value) {
    const time = normalizeMemoDueAt(value);
    if (!time) {
      return "";
    }
    const date = new Date(time);
    return [
      [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
      ].join("-"),
      [String(date.getHours()).padStart(2, "0"), String(date.getMinutes()).padStart(2, "0")].join(":")
    ].join("T");
  }

  function parseDateTimeLocalValue(value) {
    const text = cleanText(value);
    if (!text) {
      return null;
    }
    return normalizeMemoDueAt(new Date(text));
  }

  function formatDueTime(value) {
    const time = normalizeMemoDueAt(value);
    return time ? formatTime(time) : "";
  }

  function formatDateKey(value) {
    const date = value ? new Date(value) : new Date();
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  }

  function getTodayKey() {
    return formatDateKey(new Date());
  }

  const caseStatusOptions = [
    { status: "passed", label: "成功" },
    { status: "failed", label: "失败" },
    { status: "incomplete", label: "未完成" },
    { status: "pending", label: "未执行" }
  ];

  function acceleratorToDisplay(value) {
    return String(value || "")
      .replace(/\bAlt\b/g, "Option")
      .replace(/\bCommand\b/g, "Command")
      .replace(/\+/g, " + ");
  }

  function normalizeRecordedKey(event) {
    const ignored = ["Alt", "Control", "Meta", "Shift"];
    if (ignored.includes(event.key)) {
      return "";
    }

    const parts = [];
    if (event.metaKey) {
      parts.push("Command");
    }
    if (event.ctrlKey) {
      parts.push("Control");
    }
    if (event.altKey) {
      parts.push("Alt");
    }
    if (event.shiftKey) {
      parts.push("Shift");
    }

    let key = "";
    if (/^Key[A-Z]$/.test(event.code)) {
      key = event.code.slice(3);
    } else if (/^Digit[0-9]$/.test(event.code)) {
      key = event.code.slice(5);
    } else if (/^Numpad[0-9]$/.test(event.code)) {
      key = "num" + event.code.slice(6);
    } else {
      key = event.key;
    }

    if (key === " ") {
      key = "Space";
    } else if (key.length === 1) {
      key = key.toUpperCase();
    }

    if (!parts.length || !key) {
      return "";
    }
    parts.push(key);
    return parts.join("+");
  }

  function normalizeStatus(value) {
    return value === "passed" || value === "failed" ? value : "pending";
  }

  function normalizeStepSort(value) {
    return value === "asc" || value === "custom" ? value : "desc";
  }

  function statusLabel(status) {
    if (status === "passed") {
      return "成功";
    }
    if (status === "failed") {
      return "失败";
    }
    if (status === "incomplete") {
      return "未完成";
    }
    return "未执行";
  }

  function deriveCaseStatus(caseItem) {
    const steps = Array.isArray(caseItem && caseItem.steps) ? caseItem.steps : [];
    if (steps.some((step) => step.status === "failed")) {
      return "failed";
    }
    if (steps.length > 0 && steps.every((step) => step.status === "passed")) {
      return "passed";
    }
    if (steps.some((step) => step.status === "passed")) {
      return "incomplete";
    }
    return "pending";
  }

  function stepSortTime(step) {
    const time = Date.parse((step && step.createdAt) || (step && step.updatedAt) || "");
    return Number.isNaN(time) ? 0 : time;
  }

  function stepSortNumber(step) {
    const match = String((step && step.action) || "").match(/^\s*步骤\s*(\d+)[：:.\s]/);
    return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
  }

  function sortStepsByCreatedAt(steps, direction) {
    const multiplier = direction === "asc" ? 1 : -1;
    return steps.slice().sort((a, b) => {
      const timeDiff = stepSortTime(a) - stepSortTime(b);
      if (timeDiff !== 0) {
        return timeDiff * multiplier;
      }
      const numberDiff = stepSortNumber(a) - stepSortNumber(b);
      if (numberDiff !== 0 && Number.isFinite(numberDiff)) {
        return numberDiff * multiplier;
      }
      return String(a.id || "").localeCompare(String(b.id || "")) * multiplier;
    });
  }

  function getOrderedSteps(caseItem) {
    const steps = Array.isArray(caseItem && caseItem.steps) ? caseItem.steps : [];
    const sort = normalizeStepSort(caseItem && caseItem.stepSort);
    return sort === "custom" ? steps.slice() : sortStepsByCreatedAt(steps, sort);
  }

  function getStepDisplayNumber(caseItem, index, count) {
    if (normalizeStepSort(caseItem && caseItem.stepSort) !== "desc") {
      return index + 1;
    }
    return count - index;
  }

  function createBlankStep() {
    const timestamp = nowIso();
    return {
      id: createId("step"),
      action: "",
      expected: "",
      status: "pending",
      failureReason: "",
      createdAt: timestamp,
      updatedAt: timestamp
    };
  }

  function getActiveVersion() {
    if (!state.smoke || !Array.isArray(state.smoke.versions)) {
      return null;
    }
    return state.smoke.versions.find((version) => version.id === state.smoke.selectedVersionId) ||
      state.smoke.versions[0] ||
      null;
  }

  function getCasesForScene(sceneId) {
    const version = getActiveVersion();
    return (version ? version.cases : [])
      .filter((caseItem) => caseItem.sceneId === sceneId)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  function getActiveScene() {
    const version = getActiveVersion();
    if (!version) {
      return null;
    }
    return version.scenes.find((scene) => scene.id === version.selectedSceneId) || null;
  }

  function getActiveCase() {
    const version = getActiveVersion();
    if (!version) {
      return null;
    }
    return version.cases.find((caseItem) => caseItem.id === version.selectedCaseId) || null;
  }

  function getSceneStats(sceneId) {
    return getCasesForScene(sceneId).reduce(
      (stats, caseItem) => {
        const status = deriveCaseStatus(caseItem);
        stats.total += 1;
        stats[status] += 1;
        return stats;
      },
      { total: 0, passed: 0, failed: 0, incomplete: 0, pending: 0 }
    );
  }

  function createPill(text, status) {
    const pill = document.createElement("span");
    pill.className = "pill";
    if (status) {
      pill.classList.add("is-" + status);
    }
    pill.textContent = text;
    return pill;
  }

  function setSelectedId(kind, id, selected) {
    const key = kind === "scene" ? "selectedSceneIds" : "selectedCaseIds";
    const next = new Set(state[key]);
    if (selected) {
      next.add(id);
    } else {
      next.delete(id);
    }
    state[key] = Array.from(next);
  }

  function pruneBulkSelections() {
    const version = getActiveVersion();
    if (!version) {
      state.selectedSceneIds = [];
      state.selectedCaseIds = [];
      state.sceneBulkDeleteMode = false;
      state.caseBulkDeleteMode = false;
      return;
    }
    if (!state.sceneBulkDeleteMode) {
      state.selectedSceneIds = [];
    }
    if (!state.caseBulkDeleteMode) {
      state.selectedCaseIds = [];
    }
    const sceneIds = new Set(version.scenes.map((scene) => scene.id));
    state.selectedSceneIds = state.selectedSceneIds.filter((sceneId) => sceneIds.has(sceneId));

    const scene = getActiveScene();
    const visibleCaseIds = new Set(scene ? getCasesForScene(scene.id).filter(caseMatches).map((caseItem) => caseItem.id) : []);
    state.selectedCaseIds = state.selectedCaseIds.filter((caseId) => visibleCaseIds.has(caseId));
  }

  function createRecordCheckbox(kind, id, checked, label) {
    const input = document.createElement("input");
    input.className = "record-check";
    input.type = "checkbox";
    input.checked = checked;
    input.setAttribute("aria-label", label);
    input.addEventListener("click", (event) => event.stopPropagation());
    input.addEventListener("keydown", (event) => event.stopPropagation());
    input.addEventListener("change", (event) => {
      setSelectedId(kind, id, event.target.checked);
      renderSmokeLists();
    });
    return input;
  }

  function bindRecordActivation(item, handler) {
    item.addEventListener("click", handler);
    item.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      event.preventDefault();
      handler();
    });
  }

  function createEmpty(text) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = text;
    return empty;
  }

  function openAppDialog(options) {
    return new Promise((resolve) => {
      const dialogOptions = options || {};
      const backdrop = document.createElement("div");
      backdrop.className = "dialog-backdrop";

      const form = document.createElement("form");
      form.className = "app-dialog";
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (input) {
          const value = cleanText(input.value);
          if (!value) {
            error.textContent = "内容不能为空";
            input.focus();
            return;
          }
          if (dialogOptions.requiredValue && value !== dialogOptions.requiredValue) {
            error.textContent = "请输入完整版本名后再删除";
            input.focus();
            return;
          }
          close(dialogOptions.requiredValue ? true : value);
          return;
        }
        close(true);
      });

      const title = document.createElement("h3");
      title.textContent = dialogOptions.title || "确认";
      form.append(title);

      if (dialogOptions.message) {
        const message = document.createElement("p");
        message.className = "dialog-message";
        message.textContent = dialogOptions.message;
        form.append(message);
      }

      let input = null;
      if (dialogOptions.inputLabel) {
        const label = document.createElement("label");
        label.className = "field";
        const labelText = document.createElement("span");
        labelText.textContent = dialogOptions.inputLabel;
        input = document.createElement("input");
        input.type = "text";
        input.value = dialogOptions.initialValue || "";
        input.placeholder = dialogOptions.placeholder || "";
        label.append(labelText, input);
        form.append(label);
      }

      const error = document.createElement("p");
      error.className = "dialog-error";
      form.append(error);

      const actions = document.createElement("div");
      actions.className = "dialog-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = dialogOptions.cancelText || "取消";
      const confirm = document.createElement("button");
      confirm.type = "submit";
      confirm.textContent = dialogOptions.confirmText || "确认";
      if (dialogOptions.danger) {
        confirm.className = "danger";
      } else {
        confirm.className = "primary";
      }
      cancel.addEventListener("click", () => close(null));
      actions.append(cancel, confirm);
      form.append(actions);

      function handleKeydown(event) {
        if (event.key === "Escape") {
          close(null);
        }
      }

      function close(value) {
        window.removeEventListener("keydown", handleKeydown);
        backdrop.remove();
        resolve(value);
      }

      backdrop.append(form);
      document.body.append(backdrop);
      window.addEventListener("keydown", handleKeydown);
      window.setTimeout(() => {
        if (input) {
          input.focus();
          input.select();
        } else {
          cancel.focus();
        }
      }, 0);
    });
  }

  async function inputDialog(title, label, initialValue) {
    return openAppDialog({
      title,
      inputLabel: label,
      initialValue,
      confirmText: "保存"
    });
  }

  async function confirmDialog(title, message, options) {
    return Boolean(await openAppDialog(Object.assign({
      title,
      message,
      confirmText: "确认"
    }, options || {})));
  }

  function sceneStatusMatches(scene) {
    if (!state.smokeSceneStatusFilters.length) {
      return true;
    }
    const selected = new Set(state.smokeSceneStatusFilters);
    return getCasesForScene(scene.id).some((caseItem) => selected.has(deriveCaseStatus(caseItem)));
  }

  function sceneMatches(scene) {
    if (!sceneStatusMatches(scene)) {
      return false;
    }
    const keyword = state.smokeSearch.trim().toLowerCase();
    if (!keyword) {
      return true;
    }
    if ((scene.name + " " + scene.description).toLowerCase().includes(keyword)) {
      return true;
    }
    return getCasesForScene(scene.id).some((caseItem) => caseMatches(caseItem));
  }

  function caseMatches(caseItem) {
    const keyword = state.smokeSearch.trim().toLowerCase();
    if (!keyword) {
      return true;
    }
    const stepText = caseItem.steps.map((step) => step.action + " " + step.expected + " " + step.failureReason).join(" ");
    return (caseItem.title + " " + caseItem.description + " " + stepText).toLowerCase().includes(keyword);
  }

  async function loadConfig() {
    state.config = await api.config.get();
    memoPaper?.applyFont(state.config?.memoFontSize);
    applyTheme(state.config && state.config.theme);
  }

  async function loadSmoke() {
    if (enabled("smoke")) state.smoke = await api.smoke.list();
  }

  let memoLoadId = 0;
  async function loadMemo() {
    const id = ++memoLoadId;
    if (!enabled("memo")) return;
    const data = await api.memo.listData();
    if (id !== memoLoadId) return;
    state.memoNotes = data.notes;
    state.memoGroups = data.groups;
    if (state.memoGroupId !== "all" && state.memoGroupId !== "" && !data.groups.some((group) => group.id === state.memoGroupId)) state.memoGroupId = "all";
    if (state.selectedMemoId && !state.memoNotes.some((note) => note.id === state.selectedMemoId)) {
      state.selectedMemoId = "";
      state.memoDrawerOpen = false;
    }
  }

  async function applyModules(config) {
    const loadNotes = !enabled("memo") && features.enabled(config, "memo");
    const loadTests = !enabled("smoke") && features.enabled(config, "smoke");
    state.config = config;
    if (!enabled("memo")) memoLoadId++;
    if (!enabled("textDiff")) window.clearTimeout(timers.get("textDiff"));
    renderShell();
    try {
      await Promise.all([loadNotes && loadMemo(), loadTests && loadSmoke()]);
    } catch (error) {
      setToast("设置已保存，读取数据失败：" + error.message, true);
    }
    renderAll();
  }

  async function reloadAll() {
    try {
      await loadConfig();
      if (features) {
        renderShell();
        renderSettings();
      }
      await Promise.all([loadSmoke(), loadMemo()]);
      renderAll();
    } catch (error) {
      console.error(error);
      if (!bridgeApi) {
        refs.vaultLabel.textContent = "应用桥接未加载";
      }
      setToast("读取数据失败：" + error.message, true);
    }
  }

  async function refreshMemoFromExternalChange() {
    if (!enabled("memo")) return;
    try {
      await loadMemo();
      renderDashboard();
      renderMemoShell();
      renderMemoListView();
      // 刘海的数据更新不应重建正在输入的详情字段，避免丢失尚未失焦保存的文本。
      if (!state.memoDrawerOpen || !refs.memoDrawer.contains(document.activeElement)) {
        renderMemoDrawer();
      }
    } catch (error) {
      console.error(error);
      setToast("同步备忘失败：" + error.message, true);
    }
  }

  function renderAll() {
    renderShell();
    renderDashboard();
    if (enabled("smoke")) renderSmoke();
    if (enabled("memo")) renderMemo();
    if (enabled("textDiff")) renderTextDiff();
    renderSettings();
  }

  // 只暂停不可见页面的定时绘制。保存、跨窗口数据同步和后台提醒不依赖这些计时器。
  function refreshMemoBoundary() {
    if (!state.memoDrawerOpen) {
      renderMemoShell();
      renderMemoListView();
    }
  }

  function syncViewTimers() {
    const active = document.hidden ? null : state.activeModule;
    for (const [module, key, refresh, interval] of [
      ["dashboard", "dashboard-clock", renderDashboardTime, 1000],
      ["memo", "memo-boundary", refreshMemoBoundary, 30000]
    ]) {
      if (active !== module) {
        clearInterval(timers.get(key));
        timers.delete(key);
      } else if (!timers.has(key)) {
        // 再次显示时立即补齐时钟、截止状态和延期分类，避免等下一次定时刷新。
        timers.set(key, window.setInterval(refresh, interval));
        refresh();
      }
    }
  }

  function renderShell() {
    // 升级时保留原来打开的文本对比，停用工具箱后仍可单独使用。
    const grouped = tools && enabled("tools");
    const restoreDiff = grouped && state.activeModule === "textDiff" && enabled("textDiff");
    if (restoreDiff) setActiveModule("tools");
    if (!enabled(state.activeModule)) {
      const fallback = ["dashboard", "memo", "quota", "tools", "textDiff", "smoke", "settings"].find(key => validModules.has(key) && enabled(key));
      setActiveModule(fallback);
      if (fallback === "settings") setSettingsTab("modules");
    }
    syncViewTimers();
    if (state.activeModule !== "memo" && state.memoDrawerOpen) {
      state.memoDrawerOpen = false;
      renderMemoDrawer();
    }
    refs.appShell.classList.toggle("is-sidebar-collapsed", state.sidebarCollapsed);
    refs.sidebarToggleButton.textContent = state.sidebarCollapsed ? "›" : "‹";
    refs.sidebarToggleButton.setAttribute("aria-label", state.sidebarCollapsed ? "展开侧栏" : "收起侧栏");
    refs.sidebarToggleButton.title = state.sidebarCollapsed ? "展开侧栏" : "收起侧栏";
    refs.vaultLabel.textContent = state.config ? state.config.vaultPath : "Vault 未连接";
    document.querySelectorAll(".nav-button").forEach((button) => {
      button.hidden = !enabled(button.dataset.module) || Boolean(grouped && button.dataset.module === "textDiff");
      button.classList.toggle("is-active", button.dataset.module === state.activeModule);
    });
    tools?.activate(state.activeModule === "tools", state.config, restoreDiff);
    quota?.activate(state.activeModule === "quota");
    refs.dashboardModule.classList.toggle("is-active", state.activeModule === "dashboard");
    refs.smokeModule.classList.toggle("is-active", state.activeModule === "smoke");
    refs.memoModule.classList.toggle("is-active", state.activeModule === "memo");
    refs.textDiffModule.classList.toggle("is-active", state.activeModule === "textDiff");
    refs.settingsModule.classList.toggle("is-active", state.activeModule === "settings");
    refs.smokeWorkspace.classList.toggle("is-scenes-collapsed", state.scenesPanelCollapsed);
    refs.toggleScenesPanelButton.textContent = state.scenesPanelCollapsed ? "›" : "‹";
    refs.toggleScenesPanelButton.setAttribute("aria-label", state.scenesPanelCollapsed ? "展开场景列" : "收起场景列");
    refs.toggleScenesPanelButton.title = state.scenesPanelCollapsed ? "展开场景列" : "收起场景列";
  }

  function renderDashboard(options) {
    if (!enabled("dashboard")) return;
    renderDashboardTime();
    renderDashboardTodo();
    renderDailyPoem();
    if (state.activeModule === "dashboard") {
      loadDailyPoem(Boolean(options && options.forcePoem));
    }
  }

  function renderDashboardTime() {
    const now = new Date();
    refs.currentTimeText.textContent = new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).format(now);
    refs.currentDateText.textContent = new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "long"
    }).format(now);
    refs.dashboardSummary.textContent = "今天是 " + formatDateKey(now);
  }

  function renderDashboardTodo() {
    if (!enabled("dashboard") || !enabled("memo")) return;
    const todayKey = getTodayKey();
    const todoNotes = state.memoNotes.filter((note) => !note.completed);
    const todayTodo = todoNotes.filter((note) => {
      const noteDate = formatDateKey(note.updatedAt || note.createdAt);
      return noteDate === todayKey;
    });
    refs.todayTodoCount.textContent = String(todayTodo.length);
    refs.todayTodoSummary.textContent = "全部待办 " + todoNotes.length + " 条";
  }

  function renderDailyPoem() {
    refs.nextPoemButton.disabled = state.dailyPoemLoading || !state.dailyPoem;
    refs.nextPoemButton.querySelector("span").textContent =
      state.dailyPoemLoading && state.dailyPoem ? "切换中" : "换一首";
    if (state.dailyPoemLoading && !state.dailyPoem) {
      refs.dailyPoemTitle.textContent = "联网读取中";
      refs.dailyPoemContent.textContent = "正在从网页获取今日诗词...";
      refs.dailyPoemSource.textContent = "";
      return;
    }

    if (state.dailyPoem && state.dailyPoem.error) {
      refs.dailyPoemTitle.textContent = "每日一首诗";
      refs.dailyPoemContent.textContent = "联网读取失败";
      refs.dailyPoemSource.textContent = "请稍后重试：" + state.dailyPoem.error;
      return;
    }

    if (!state.dailyPoem) {
      refs.dailyPoemTitle.textContent = "每日一首诗";
      refs.dailyPoemContent.textContent = "等待联网读取...";
      refs.dailyPoemSource.textContent = "";
      return;
    }

    refs.dailyPoemTitle.textContent = state.dailyPoem.title + " · " + (state.dailyPoem.author || "毛泽东");
    refs.dailyPoemContent.textContent = state.dailyPoem.content || "-";
    refs.dailyPoemSource.textContent = state.dailyPoem.offline ? "离线选诗 · 联网读取暂不可用" : (state.dailyPoem.cached ? "本地缓存" : "实时联网读取") + " · 来源：" +
      state.dailyPoem.sourceName +
      " · " +
      state.dailyPoem.sourceUrl;
  }

  async function loadDailyPoem(force, next = false) {
    const dateKey = getTodayKey();
    const dateChanged = Boolean(state.dailyPoemDateKey && state.dailyPoemDateKey !== dateKey);
    if (state.dailyPoemLoading || !enabled("dashboard")) {
      return;
    }
    if (!force && !next && state.dailyPoem && !state.dailyPoem.error && state.dailyPoemDateKey === dateKey) {
      return;
    }

    state.dailyPoemLoading = true;
    state.dailyPoemDateKey = dateKey;
    if (dateChanged || (force && !next)) {
      state.dailyPoem = null;
    }
    renderDailyPoem();

    try {
      state.dailyPoem = await api.poem.getDaily(dateKey, next ? state.dailyPoem?.title : undefined);
      refs.dailyPoemContent.scrollTop = 0;
    } catch (error) {
      console.error(error);
      if (next && state.dailyPoem?.title) {
        setToast("暂时无法换诗，请稍后重试", true);
      } else {
        state.dailyPoem = { error: error.message || String(error) };
      }
    } finally {
      state.dailyPoemLoading = false;
      renderDailyPoem();
    }
  }

  function showMemoList() {
    setActiveModule("memo");
    renderShell();
    renderMemo();
  }

  function showDashboard() {
    setActiveModule("dashboard");
    renderShell();
    renderDashboard({ forcePoem: true });
  }

  function countTextLines(value) {
    const text = String(value || "");
    return text ? text.split(/\r\n|\r|\n/).length : 0;
  }

  function formatTextDiffMeta(value) {
    const text = String(value || "");
    return text.length + " 字符 · " + countTextLines(text) + " 行";
  }

  function getTextDiffStats() {
    const result = state.textDiff.result;
    return result && result.stats ? result.stats : { added: 0, removed: 0, changed: 0 };
  }

  function getTextDiffBlocks() {
    const result = state.textDiff.result;
    if (!result) {
      return [];
    }
    if (Array.isArray(result.blocks)) {
      return result.blocks;
    }
    return [{
      type: "equal",
      left: result.parts && result.parts.left,
      right: result.parts && result.parts.right,
      unified: result.parts && result.parts.unified
    }];
  }

  function getTextDiffDifferenceBlocks() {
    return getTextDiffBlocks().filter((block) => block && block.type !== "equal");
  }

  function updateTextDiffNavigation() {
    const differenceBlocks = getTextDiffDifferenceBlocks();
    const count = differenceBlocks.length;
    const active = count ? Math.min(Math.max(state.textDiff.activeDiffIndex, -1), count - 1) : -1;
    state.textDiff.activeDiffIndex = active;
    refs.textDiffPosition.textContent = active >= 0 ? (active + 1) + " / " + count : "0 / " + count;
    refs.textDiffPreviousButton.disabled = count === 0;
    refs.textDiffNextButton.disabled = count === 0;
  }

  function setTextDiffInputValue(input, value) {
    if (input.value !== value) {
      input.value = value;
    }
  }

  function renderTextDiff() {
    const diffState = state.textDiff;
    setTextDiffInputValue(refs.textDiffLeftInput, diffState.left);
    setTextDiffInputValue(refs.textDiffRightInput, diffState.right);
    refs.textDiffModeSelect.value = diffState.mode;
    refs.textDiffIgnoreWhitespaceInput.checked = diffState.ignoreWhitespace;
    refs.textDiffIgnoreCaseInput.checked = diffState.ignoreCase;
    refs.textDiffStripCrInput.checked = diffState.stripTrailingCr;
    refs.textDiffLeftMeta.textContent = formatTextDiffMeta(diffState.left);
    refs.textDiffRightMeta.textContent = formatTextDiffMeta(diffState.right);

    const stats = getTextDiffStats();
    refs.textDiffAddedCount.textContent = "新增 " + stats.added;
    refs.textDiffRemovedCount.textContent = "删除 " + stats.removed;
    refs.textDiffChangedCount.textContent = "变更 " + stats.changed;
    refs.textDiffSplitViewButton.classList.toggle("is-active", diffState.view === "split");
    refs.textDiffUnifiedViewButton.classList.toggle("is-active", diffState.view === "unified");
    refs.copyTextDiffButton.disabled = !diffState.result || diffState.loading;
    updateTextDiffNavigation();

    if (diffState.loading) {
      refs.textDiffSummary.textContent = "对比中...";
    } else if (diffState.error) {
      refs.textDiffSummary.textContent = "对比失败：" + diffState.error;
    } else if (!diffState.left && !diffState.right) {
      refs.textDiffSummary.textContent = "粘贴左右文本开始对比";
    } else if (diffState.result && diffState.result.isEqual) {
      refs.textDiffSummary.textContent = "完全一致";
    } else if (diffState.result) {
      refs.textDiffSummary.textContent = "有差异 · 新增 " + stats.added + " · 删除 " + stats.removed + " · 变更 " + stats.changed;
    } else {
      refs.textDiffSummary.textContent = "等待对比";
    }

    renderTextDiffResult();
  }

  function appendTextDiffParts(container, parts) {
    (Array.isArray(parts) ? parts : []).forEach((part) => {
      const span = document.createElement("span");
      span.className = "text-diff-part is-" + (part.type || "equal");
      span.textContent = String(part.value || "");
      container.appendChild(span);
    });
  }

  function createTextDiffEmpty(message) {
    const empty = document.createElement("div");
    empty.className = "text-diff-empty";
    empty.textContent = message;
    return empty;
  }

  function createTextDiffBlock(block, key) {
    const element = document.createElement("pre");
    element.className = "text-diff-block is-" + (block.type || "equal");
    if (block.type !== "equal" && block.diffIndex) {
      element.dataset.diffPoint = String(block.diffIndex);
      element.setAttribute("aria-label", "差异 " + block.diffIndex);
      element.classList.toggle("is-current", state.textDiff.activeDiffIndex === block.diffIndex - 1);
    }
    appendTextDiffParts(element, block[key]);
    if (!element.textContent) {
      element.classList.add("is-empty");
      element.textContent = "∅";
    }
    return element;
  }

  function renderTextDiffResult() {
    refs.textDiffResult.textContent = "";
    const diffState = state.textDiff;
    if (diffState.loading) {
      refs.textDiffResult.appendChild(createTextDiffEmpty("正在计算差异..."));
      return;
    }
    if (diffState.error) {
      refs.textDiffResult.appendChild(createTextDiffEmpty("对比失败：" + diffState.error));
      return;
    }
    if (!diffState.left && !diffState.right) {
      refs.textDiffResult.appendChild(createTextDiffEmpty("在上方粘贴两段文本，差异会自动显示在这里。"));
      return;
    }
    if (!diffState.result) {
      refs.textDiffResult.appendChild(createTextDiffEmpty("等待输入完成后自动对比。"));
      return;
    }

    const blocks = getTextDiffBlocks();
    if (diffState.view === "unified") {
      const unified = document.createElement("div");
      unified.className = "text-diff-unified";
      blocks.forEach((block) => unified.appendChild(createTextDiffBlock(block, "unified")));
      refs.textDiffResult.appendChild(unified);
      return;
    }

    const split = document.createElement("div");
    split.className = "text-diff-split";
    const leftPane = document.createElement("section");
    leftPane.className = "text-diff-pane";
    const leftTitle = document.createElement("div");
    leftTitle.className = "text-diff-pane-title";
    leftTitle.textContent = "原文本";
    leftPane.appendChild(leftTitle);
    const rightPane = document.createElement("section");
    rightPane.className = "text-diff-pane";
    const rightTitle = document.createElement("div");
    rightTitle.className = "text-diff-pane-title";
    rightTitle.textContent = "新文本";
    rightPane.appendChild(rightTitle);
    const leftBody = document.createElement("div");
    leftBody.className = "text-diff-pane-body";
    const rightBody = document.createElement("div");
    rightBody.className = "text-diff-pane-body";
    blocks.forEach((block) => {
      leftBody.appendChild(createTextDiffBlock(block, "left"));
      rightBody.appendChild(createTextDiffBlock(block, "right"));
    });
    leftPane.appendChild(leftBody);
    rightPane.appendChild(rightBody);
    split.append(leftPane, rightPane);
    refs.textDiffResult.appendChild(split);
  }

  function navigateTextDiff(direction) {
    const differenceBlocks = getTextDiffDifferenceBlocks();
    if (!differenceBlocks.length) {
      return;
    }
    const count = differenceBlocks.length;
    const current = state.textDiff.activeDiffIndex;
    state.textDiff.activeDiffIndex = current < 0
      ? direction > 0 ? 0 : count - 1
      : (current + direction + count) % count;
    updateTextDiffNavigation();
    refs.textDiffResult.querySelectorAll("[data-diff-point]").forEach((element) => {
      element.classList.toggle("is-current", element.dataset.diffPoint === String(state.textDiff.activeDiffIndex + 1));
    });
    const target = refs.textDiffResult.querySelector("[data-diff-point=\"" + (state.textDiff.activeDiffIndex + 1) + "\"]");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function scheduleTextDiffCompare() {
    state.textDiff.activeDiffIndex = -1;
    state.textDiff.requestId += 1;
    window.clearTimeout(timers.get("textDiff"));
    timers.set("textDiff", window.setTimeout(compareTextDiffNow, 250));
  }

  async function compareTextDiffNow() {
    window.clearTimeout(timers.get("textDiff"));
    const diffState = state.textDiff;
    const requestId = diffState.requestId + 1;
    diffState.requestId = requestId;
    diffState.error = "";
    if (!diffState.left && !diffState.right) {
      diffState.loading = false;
      diffState.result = null;
      renderTextDiff();
      return;
    }

    diffState.loading = true;
    renderTextDiff();
    try {
      const result = await api.textDiff.compare({
        left: diffState.left,
        right: diffState.right,
        mode: diffState.mode,
        options: {
          ignoreWhitespace: diffState.ignoreWhitespace,
          ignoreCase: diffState.ignoreCase,
          stripTrailingCr: diffState.stripTrailingCr
        }
      });
      if (state.textDiff.requestId !== requestId) {
        return;
      }
      state.textDiff.result = result;
      state.textDiff.error = "";
    } catch (error) {
      if (state.textDiff.requestId !== requestId) {
        return;
      }
      console.error(error);
      state.textDiff.result = null;
      state.textDiff.error = error.message || String(error);
    } finally {
      if (state.textDiff.requestId === requestId) {
        state.textDiff.loading = false;
        renderTextDiff();
      }
    }
  }

  function updateTextDiffFromControls() {
    state.textDiff.mode = refs.textDiffModeSelect.value === "word" || refs.textDiffModeSelect.value === "char" ? refs.textDiffModeSelect.value : "line";
    state.textDiff.ignoreWhitespace = refs.textDiffIgnoreWhitespaceInput.checked;
    state.textDiff.ignoreCase = refs.textDiffIgnoreCaseInput.checked;
    state.textDiff.stripTrailingCr = refs.textDiffStripCrInput.checked;
    scheduleTextDiffCompare();
    renderTextDiff();
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return;
    }
    const input = document.createElement("textarea");
    input.value = text;
    input.setAttribute("readonly", "readonly");
    input.style.position = "fixed";
    input.style.left = "-9999px";
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    input.remove();
  }

  async function copyTextDiffUnified() {
    const result = state.textDiff.result;
    if (!result || !result.unifiedText) {
      setToast("没有可复制的 diff");
      return;
    }
    await copyTextToClipboard(result.unifiedText);
    setToast("已复制统一 diff");
  }

  function renderSmoke() {
    if (!state.smoke) {
      return;
    }
    renderSmokeLists();
    renderCaseEditor();
  }

  function renderSmokeLists() {
    pruneBulkSelections();
    renderSmokeVersions();
    renderSceneStatusFilter();
    renderSmokeSummary();
    renderBulkActions();
    renderScenes();
    renderSceneDetail();
    renderCases();
  }

  function renderSmokeWithoutEditor() {
    pruneBulkSelections();
    renderSmokeVersions();
    renderSceneStatusFilter();
    renderSmokeSummary();
    renderBulkActions();
    renderScenes();
    renderCases();
  }

  function renderBulkActions() {
    const version = getActiveVersion();
    const visibleSceneCount = version ? version.scenes.filter(sceneMatches).length : 0;
    const scene = getActiveScene();
    const visibleCaseCount = scene ? getCasesForScene(scene.id).filter(caseMatches).length : 0;
    const sceneCount = state.selectedSceneIds.length;
    const caseCount = state.selectedCaseIds.length;
    if (state.sceneBulkDeleteMode && visibleSceneCount === 0) {
      state.sceneBulkDeleteMode = false;
      state.selectedSceneIds = [];
    }
    if (state.caseBulkDeleteMode && visibleCaseCount === 0) {
      state.caseBulkDeleteMode = false;
      state.selectedCaseIds = [];
    }

    refs.deleteSelectedScenesButton.disabled = !state.sceneBulkDeleteMode && visibleSceneCount === 0;
    refs.deleteSelectedCasesButton.disabled = !state.caseBulkDeleteMode && visibleCaseCount === 0;
    refs.deleteSelectedScenesButton.classList.toggle("is-active", state.sceneBulkDeleteMode);
    refs.deleteSelectedCasesButton.classList.toggle("is-active", state.caseBulkDeleteMode);
    refs.deleteSelectedScenesButton.textContent = state.sceneBulkDeleteMode
      ? (sceneCount ? "删除选中 " + sceneCount : "退出批量")
      : "批量删除";
    refs.deleteSelectedCasesButton.textContent = state.caseBulkDeleteMode
      ? (caseCount ? "删除选中 " + caseCount : "退出批量")
      : "批量删除";
  }

  function renderSmokeVersions() {
    const versions = state.smoke && Array.isArray(state.smoke.versions) ? state.smoke.versions : [];
    refs.smokeVersionSelect.replaceChildren();
    versions.forEach((version) => {
      const option = document.createElement("option");
      option.value = version.id;
      option.textContent = version.name;
      refs.smokeVersionSelect.append(option);
    });
    refs.smokeVersionSelect.value = state.smoke ? state.smoke.selectedVersionId : "";
    const hasVersion = versions.length > 0;
    refs.smokeVersionSelect.disabled = !hasVersion;
    refs.renameVersionButton.disabled = !hasVersion;
    refs.deleteVersionButton.disabled = !hasVersion;
  }

  function renderSceneStatusFilter() {
    const selected = new Set(state.smokeSceneStatusFilters);
    const isOpen = !refs.sceneStatusFilterMenu.hidden;
    refs.sceneStatusFilterMenu.replaceChildren();

    const head = document.createElement("div");
    head.className = "scene-status-menu-head";
    const title = document.createElement("span");
    title.textContent = "Case 状态";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "small";
    clear.textContent = "清空";
    clear.disabled = selected.size === 0;
    clear.addEventListener("click", () => {
      state.smokeSceneStatusFilters = [];
      renderSmoke();
    });
    head.append(title, clear);
    refs.sceneStatusFilterMenu.append(head);

    caseStatusOptions.forEach((option) => {
      const label = document.createElement("label");
      label.className = "scene-status-option";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = option.status;
      input.checked = selected.has(option.status);
      input.addEventListener("change", () => {
        if (input.checked) {
          state.smokeSceneStatusFilters = Array.from(new Set(state.smokeSceneStatusFilters.concat(option.status)));
        } else {
          state.smokeSceneStatusFilters = state.smokeSceneStatusFilters.filter((status) => status !== option.status);
        }
        renderSmoke();
      });
      const labelText = document.createElement("span");
      labelText.textContent = option.label;
      label.append(input, labelText);
      refs.sceneStatusFilterMenu.append(label);
    });

    refs.sceneStatusFilterMenu.hidden = !isOpen;
    refs.sceneStatusFilterButton.classList.toggle("is-active", selected.size > 0);
    refs.sceneStatusFilterButton.textContent = selected.size ? "状态 " + selected.size : "状态筛选";
    refs.sceneStatusFilterButton.setAttribute("aria-expanded", isOpen ? "true" : "false");
  }

  function renderSmokeSummary() {
    const version = getActiveVersion();
    if (!version) {
      refs.smokeSummary.textContent = "还没有版本";
      return;
    }
    const stats = version.cases.reduce(
      (acc, caseItem) => {
        acc[deriveCaseStatus(caseItem)] += 1;
        return acc;
      },
      { passed: 0, failed: 0, incomplete: 0, pending: 0 }
    );
    refs.smokeSummary.textContent =
      version.name +
      " · " +
      version.scenes.length +
      " 个场景 · Case " +
      version.cases.length +
      " · 成功 " +
      stats.passed +
      " · 失败 " +
      stats.failed +
      " · 未完成 " +
      stats.incomplete +
      " · 未执行 " +
      stats.pending;
  }

  function renderScenes() {
    refs.scenesList.replaceChildren();
    const version = getActiveVersion();
    if (!version) {
      refs.scenesList.append(createEmpty("先新建一个版本"));
      return;
    }
    const scenes = version.scenes.filter(sceneMatches);
    if (!scenes.length) {
      refs.scenesList.append(createEmpty(version.scenes.length
        ? (state.smokeSceneStatusFilters.length ? "没有匹配状态的场景" : "没有匹配场景")
        : "还没有场景"));
      return;
    }

    scenes.forEach((scene) => {
      const stats = getSceneStats(scene.id);
      const item = document.createElement("article");
      const isSelected = state.selectedSceneIds.includes(scene.id);
      item.className = "record-button scene-record";
      item.role = "button";
      item.tabIndex = 0;
      item.classList.toggle("is-active", scene.id === version.selectedSceneId);
      item.classList.toggle("selectable-record", state.sceneBulkDeleteMode);
      item.classList.toggle("is-selected", state.sceneBulkDeleteMode && isSelected);
      bindRecordActivation(item, async () => {
        if (state.sceneBulkDeleteMode) {
          setSelectedId("scene", scene.id, !state.selectedSceneIds.includes(scene.id));
          renderSmokeLists();
          return;
        }
        state.smoke = await api.smoke.selectScene(scene.id);
        state.selectedCaseIds = [];
        renderSmoke();
      });

      const content = document.createElement("div");
      content.className = "record-main";
      const title = document.createElement("strong");
      title.textContent = scene.name;
      const desc = document.createElement("span");
      desc.textContent = scene.description || "暂无说明";
      content.append(title, desc);

      const metrics = document.createElement("div");
      metrics.className = "metric-row";
      metrics.append(
        createPill("Case " + stats.total),
        createPill("成功 " + stats.passed, "passed"),
        createPill("失败 " + stats.failed, "failed"),
        createPill("未完成 " + stats.incomplete, "incomplete"),
        createPill("未执行 " + stats.pending, "pending")
      );
      const body = document.createElement("div");
      body.className = "record-body";
      body.append(content, metrics);
      if (state.sceneBulkDeleteMode) {
        item.append(createRecordCheckbox("scene", scene.id, isSelected, "选择场景 " + scene.name));
      }
      item.append(body);
      refs.scenesList.append(item);
    });
  }

  function renderSceneDetail() {
    refs.sceneDetail.replaceChildren();
    const scene = getActiveScene();
    if (!scene) {
      refs.sceneDetail.append(createEmpty("先新建一个场景"));
      return;
    }

    const name = document.createElement("input");
    name.className = "text-input";
    name.type = "text";
    name.value = scene.name;
    name.addEventListener("input", () => {
      scene.name = cleanText(name.value) || "默认场景";
      scheduleSceneSave(scene);
    });

    const desc = document.createElement("textarea");
    desc.className = "text-area compact";
    desc.placeholder = "场景说明";
    desc.value = scene.description;
    desc.addEventListener("input", () => {
      scene.description = desc.value;
      scheduleSceneSave(scene);
    });

    const actions = document.createElement("div");
    actions.className = "inline-actions";
    const deleteButton = document.createElement("button");
    deleteButton.className = "danger";
    deleteButton.type = "button";
    deleteButton.textContent = "删除场景";
    deleteButton.addEventListener("click", async () => {
      if (!await confirmDialog("删除场景", "确定删除这个场景和其中所有 Case 吗？", { danger: true, confirmText: "删除" })) {
        return;
      }
      state.smoke = await api.smoke.deleteScene(scene.id);
      state.selectedSceneIds = state.selectedSceneIds.filter((sceneId) => sceneId !== scene.id);
      state.selectedCaseIds = [];
      state.sceneBulkDeleteMode = false;
      state.caseBulkDeleteMode = false;
      setToast("场景已删除");
      renderSmoke();
    });
    actions.append(deleteButton);
    refs.sceneDetail.append(name, desc, actions);
  }

  function renderCases() {
    refs.casesList.replaceChildren();
    const scene = getActiveScene();
    if (!scene) {
      refs.casesList.append(createEmpty("先新建一个场景"));
      return;
    }
    const cases = getCasesForScene(scene.id).filter(caseMatches);
    if (!cases.length) {
      refs.casesList.append(createEmpty(getCasesForScene(scene.id).length ? "没有匹配 Case" : "这个场景还没有 Case"));
      return;
    }

    cases.forEach((caseItem) => {
      const status = deriveCaseStatus(caseItem);
      const item = document.createElement("article");
      const isSelected = state.selectedCaseIds.includes(caseItem.id);
      item.className = "record-button case-record";
      item.role = "button";
      item.tabIndex = 0;
      const version = getActiveVersion();
      item.classList.toggle("is-active", Boolean(version && caseItem.id === version.selectedCaseId));
      item.classList.toggle("selectable-record", state.caseBulkDeleteMode);
      item.classList.toggle("is-selected", state.caseBulkDeleteMode && isSelected);
      bindRecordActivation(item, async () => {
        if (state.caseBulkDeleteMode) {
          setSelectedId("case", caseItem.id, !state.selectedCaseIds.includes(caseItem.id));
          renderSmokeLists();
          return;
        }
        state.smoke = await api.smoke.selectCase(caseItem.id);
        renderSmoke();
      });

      const content = document.createElement("div");
      content.className = "record-main";
      const title = document.createElement("strong");
      title.textContent = caseItem.title;
      const desc = document.createElement("span");
      desc.textContent = caseItem.description || "暂无说明";
      content.append(title, desc);

      const metrics = document.createElement("div");
      metrics.className = "metric-row fixed";
      metrics.append(createPill(statusLabel(status), status), createPill("步骤 " + caseItem.steps.length));
      const body = document.createElement("div");
      body.className = "record-body";
      body.append(content, metrics);
      if (state.caseBulkDeleteMode) {
        item.append(createRecordCheckbox("case", caseItem.id, isSelected, "选择 Case " + caseItem.title));
      }
      item.append(body);
      refs.casesList.append(item);
    });
  }

  function renderCaseEditor() {
    refs.caseEditor.replaceChildren();
    const caseItem = getActiveCase();
    if (!caseItem) {
      refs.caseEditor.append(createEmpty("选择或新建一个 Case"));
      return;
    }

    const head = document.createElement("div");
    head.className = "editor-head";
    const titleInput = document.createElement("input");
    titleInput.className = "text-input title";
    titleInput.type = "text";
    titleInput.value = caseItem.title;
    titleInput.addEventListener("input", () => {
      caseItem.title = cleanText(titleInput.value) || "未命名 Case";
      scheduleCaseSave(caseItem);
    });

    const descInput = document.createElement("textarea");
    descInput.className = "text-area compact";
    descInput.placeholder = "Case 说明";
    descInput.value = caseItem.description;
    descInput.addEventListener("input", () => {
      caseItem.description = descInput.value;
      scheduleCaseSave(caseItem);
    });

    const meta = document.createElement("div");
    meta.className = "case-meta";
    meta.append(createPill(statusLabel(deriveCaseStatus(caseItem)), deriveCaseStatus(caseItem)));
    const updated = document.createElement("span");
    updated.textContent = "更新 " + formatTime(caseItem.updatedAt);
    meta.append(updated);
    head.append(titleInput, descInput, meta);

    const actions = document.createElement("div");
    actions.className = "toolbar-actions";
    actions.append(
      makeButton("全部成功", "pass", () => markCasePassed(caseItem)),
      makeButton("标记失败", "fail", () => markCaseFailed(caseItem)),
      makeButton("新增步骤", "", () => addStep(caseItem)),
      makeButton("复制 Case", "", () => duplicateCase(caseItem)),
      makeSortButton(caseItem, "desc"),
      makeSortButton(caseItem, "asc"),
      makeButton("删除 Case", "danger", () => deleteCase(caseItem))
    );

    const steps = document.createElement("div");
    steps.className = "steps-list";
    const orderedSteps = getOrderedSteps(caseItem);
    if (!orderedSteps.length) {
      steps.append(createEmpty("还没有步骤"));
    } else {
      orderedSteps.forEach((step, index) => {
        steps.append(createStepElement(caseItem, step, index, orderedSteps.length));
      });
    }
    refs.caseEditor.append(head, actions, steps);
  }

  function makeButton(text, className, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    if (className) {
      button.className = className;
    }
    button.addEventListener("click", handler);
    return button;
  }

  function makeSortButton(caseItem, direction) {
    const button = makeButton(direction === "asc" ? "步骤正序" : "步骤倒序", "", async () => {
      state.smoke = await api.smoke.updateCase(caseItem.id, { stepSort: direction });
      renderSmoke();
    });
    button.classList.toggle("is-active", normalizeStepSort(caseItem.stepSort) === direction);
    return button;
  }

  function createStepElement(caseItem, step, index, count) {
    const item = document.createElement("section");
    item.className = "step-item is-" + step.status;

    const head = document.createElement("div");
    head.className = "step-head";
    const title = document.createElement("div");
    title.className = "step-title";
    const indexNode = document.createElement("span");
    indexNode.className = "step-index";
    indexNode.textContent = String(getStepDisplayNumber(caseItem, index, count));
    title.append(indexNode, document.createTextNode("步骤"));

    const tools = document.createElement("div");
    tools.className = "step-tools";
    const up = makeButton("上移", "", () => moveStep(caseItem, index, -1));
    const down = makeButton("下移", "", () => moveStep(caseItem, index, 1));
    up.disabled = index === 0;
    down.disabled = index === count - 1;
    tools.append(up, down, makeButton("删除", "danger", () => deleteStep(caseItem, step.id)));
    head.append(title, tools);

    const grid = document.createElement("div");
    grid.className = "step-grid";
    grid.append(
      createStepTextarea("操作流程", step.action, (value) => {
        step.action = value;
        step.updatedAt = nowIso();
        scheduleCaseStepsSave(caseItem);
      }),
      createStepTextarea("期望结果", step.expected, (value) => {
        step.expected = value;
        step.updatedAt = nowIso();
        scheduleCaseStepsSave(caseItem);
      })
    );

    const statusRow = document.createElement("div");
    statusRow.className = "step-status-row";
    statusRow.append(createPill(statusLabel(step.status), step.status));
    const statusActions = document.createElement("div");
    statusActions.className = "step-status-actions";
    statusActions.append(
      makeButton("未执行", "", () => setStepStatus(caseItem, step.id, "pending")),
      makeButton("成功", "pass", () => setStepStatus(caseItem, step.id, "passed")),
      makeButton("失败", "fail", () => setStepStatus(caseItem, step.id, "failed"))
    );
    statusRow.append(statusActions);
    item.append(head, grid, statusRow);

    if (step.status === "failed") {
      item.append(createStepTextarea("失败原因", step.failureReason, (value) => {
        step.failureReason = value;
        step.updatedAt = nowIso();
        scheduleCaseStepsSave(caseItem);
      }));
    }

    return item;
  }

  function createStepTextarea(labelText, value, onInput) {
    const label = document.createElement("label");
    label.className = "field";
    const labelNode = document.createElement("span");
    labelNode.textContent = labelText;
    const textarea = document.createElement("textarea");
    textarea.className = "text-area";
    textarea.value = value;
    textarea.rows = 2;
    textarea.addEventListener("input", () => onInput(textarea.value));
    label.append(labelNode, textarea);
    return label;
  }

  function scheduleSceneSave(scene) {
    schedule("scene:" + scene.id, async () => {
      state.smoke = await api.smoke.updateScene(scene.id, { name: scene.name, description: scene.description });
      renderSmokeWithoutEditor();
    });
  }

  function scheduleCaseSave(caseItem) {
    schedule("case:" + caseItem.id, async () => {
      state.smoke = await api.smoke.updateCase(caseItem.id, { title: caseItem.title, description: caseItem.description });
      renderSmokeWithoutEditor();
    });
  }

  function scheduleCaseStepsSave(caseItem) {
    schedule("case-steps:" + caseItem.id, async () => {
      state.smoke = await api.smoke.updateCase(caseItem.id, { steps: caseItem.steps });
      renderSmokeWithoutEditor();
    });
  }

  function schedule(key, job) {
    window.clearTimeout(timers.get(key));
    timers.set(key, window.setTimeout(async () => {
      try {
        await job();
      } catch (error) {
        console.error(error);
        setToast("保存失败：" + error.message, true);
      } finally {
        timers.delete(key);
      }
    }, 500));
  }

  async function addStep(caseItem) {
    const nextSteps = [createBlankStep()].concat(getOrderedSteps(caseItem));
    const stepSort = normalizeStepSort(caseItem.stepSort) === "desc" ? "desc" : "custom";
    state.smoke = await api.smoke.updateCase(caseItem.id, { steps: nextSteps, stepSort });
    renderSmoke();
  }

  async function markCasePassed(caseItem) {
    const timestamp = nowIso();
    const steps = (caseItem.steps.length ? caseItem.steps : [createBlankStep()]).map((step) =>
      Object.assign({}, step, { status: "passed", failureReason: "", updatedAt: timestamp })
    );
    state.smoke = await api.smoke.updateCase(caseItem.id, { steps });
    setToast("Case 已全部成功");
    renderSmoke();
  }

  async function markCaseFailed(caseItem) {
    const orderedSteps = getOrderedSteps(caseItem);
    let step = orderedSteps.find((item) => item.status === "failed") || orderedSteps.find((item) => item.status !== "passed");
    let steps = caseItem.steps;
    let stepSort = caseItem.stepSort;
    if (!step) {
      step = createBlankStep();
      steps = [step].concat(orderedSteps);
      stepSort = normalizeStepSort(caseItem.stepSort) === "desc" ? "desc" : "custom";
    }
    step.status = "failed";
    step.updatedAt = nowIso();
    state.smoke = await api.smoke.updateCase(caseItem.id, { steps, stepSort });
    setToast("已标记失败，请补充失败原因");
    renderSmoke();
  }

  async function moveStep(caseItem, index, direction) {
    const steps = getOrderedSteps(caseItem);
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= steps.length) {
      return;
    }
    const [step] = steps.splice(index, 1);
    steps.splice(nextIndex, 0, step);
    state.smoke = await api.smoke.updateCase(caseItem.id, { steps, stepSort: "custom" });
    renderSmoke();
  }

  async function deleteStep(caseItem, stepId) {
    if (caseItem.steps.length === 1 && !await confirmDialog("删除步骤", "删除最后一个步骤后，这个 Case 会回到未执行状态。确定删除吗？", { danger: true, confirmText: "删除" })) {
      return;
    }
    state.smoke = await api.smoke.updateCase(caseItem.id, { steps: getOrderedSteps(caseItem).filter((step) => step.id !== stepId) });
    renderSmoke();
  }

  async function setStepStatus(caseItem, stepId, status) {
    const step = caseItem.steps.find((item) => item.id === stepId);
    if (!step) {
      return;
    }
    step.status = normalizeStatus(status);
    if (step.status !== "failed") {
      step.failureReason = "";
    }
    step.updatedAt = nowIso();
    state.smoke = await api.smoke.updateCase(caseItem.id, { steps: caseItem.steps });
    renderSmoke();
  }

  async function duplicateCase(caseItem) {
    state.smoke = await api.smoke.duplicateCase(caseItem.id);
    setToast("Case 已复制");
    renderSmoke();
  }

  async function deleteCase(caseItem) {
    if (!await confirmDialog("删除 Case", "确定删除这个 Case 吗？", { danger: true, confirmText: "删除" })) {
      return;
    }
    state.smoke = await api.smoke.deleteCase(caseItem.id);
    state.selectedCaseIds = state.selectedCaseIds.filter((caseId) => caseId !== caseItem.id);
    if (!state.selectedCaseIds.length) {
      state.caseBulkDeleteMode = false;
    }
    setToast("Case 已删除");
    renderSmoke();
  }

  async function deleteSelectedScenes() {
    if (!state.sceneBulkDeleteMode) {
      state.sceneBulkDeleteMode = true;
      state.selectedSceneIds = [];
      renderSmokeLists();
      return;
    }

    const version = getActiveVersion();
    const selected = state.selectedSceneIds.slice();
    if (!version || !selected.length) {
      state.sceneBulkDeleteMode = false;
      state.selectedSceneIds = [];
      renderSmokeLists();
      return;
    }
    const selectedSet = new Set(selected);
    const sceneCount = version.scenes.filter((scene) => selectedSet.has(scene.id)).length;
    const caseCount = version.cases.filter((caseItem) => selectedSet.has(caseItem.sceneId)).length;
    if (!sceneCount) {
      state.selectedSceneIds = [];
      renderSmokeLists();
      return;
    }
    const message = "确定删除选中的 " + sceneCount + " 个场景吗？会同时删除其中 " + caseCount + " 个 Case。删除前会自动备份数据文件。";
    if (!await confirmDialog("批量删除场景", message, { danger: true, confirmText: "批量删除" })) {
      return;
    }
    refs.deleteSelectedScenesButton.disabled = true;
    state.smoke = await api.smoke.deleteScenes(selected);
    state.selectedSceneIds = [];
    state.selectedCaseIds = [];
    state.sceneBulkDeleteMode = false;
    state.caseBulkDeleteMode = false;
    setToast("已删除 " + sceneCount + " 个场景");
    renderSmoke();
  }

  async function deleteSelectedCases() {
    if (!state.caseBulkDeleteMode) {
      state.caseBulkDeleteMode = true;
      state.selectedCaseIds = [];
      renderSmokeLists();
      return;
    }

    const selected = state.selectedCaseIds.slice();
    if (!selected.length) {
      state.caseBulkDeleteMode = false;
      state.selectedCaseIds = [];
      renderSmokeLists();
      return;
    }
    const message = "确定删除选中的 " + selected.length + " 个 Case 吗？删除前会自动备份数据文件。";
    if (!await confirmDialog("批量删除 Case", message, { danger: true, confirmText: "批量删除" })) {
      return;
    }
    refs.deleteSelectedCasesButton.disabled = true;
    state.smoke = await api.smoke.deleteCases(selected);
    state.selectedCaseIds = [];
    state.caseBulkDeleteMode = false;
    setToast("已删除 " + selected.length + " 个 Case");
    renderSmoke();
  }

  async function createVersionFromPrompt() {
    const name = cleanText(await inputDialog("新建版本", "版本名称", "新版本"));
    if (!name) {
      return;
    }
    state.smoke = await api.smoke.createVersion({ name, description: "" });
    setToast("版本已创建");
    renderSmoke();
  }

  async function renameActiveVersionFromPrompt() {
    const version = getActiveVersion();
    if (!version) {
      return;
    }
    const name = cleanText(await inputDialog("重命名版本", "版本名称", version.name));
    if (!name || name === version.name) {
      return;
    }
    state.smoke = await api.smoke.updateVersion(version.id, { name });
    setToast("版本已重命名");
    renderSmoke();
  }

  async function deleteActiveVersion() {
    const version = getActiveVersion();
    if (!version) {
      return;
    }
    const confirmed = await openAppDialog({
      title: "删除版本",
      message: "将删除版本「" + version.name + "」中的 " + version.scenes.length + " 个场景、" + version.cases.length + " 个 Case。删除前会自动备份 smoke.json。请输入完整版本名确认。",
      inputLabel: "输入版本名",
      placeholder: version.name,
      requiredValue: version.name,
      confirmText: "删除版本",
      danger: true
    });
    if (!confirmed) {
      return;
    }
    state.smoke = await api.smoke.deleteVersion(version.id);
    setToast("版本已删除");
    renderSmoke();
  }

  function getFilteredMemoNotes() {
    const keyword = state.memoSearch.trim().toLowerCase();
    return state.memoNotes.filter((note) => window.memoGroups.matches(note, state.memoGroupId)
      && (!keyword || getMemoSearchText(note).includes(keyword)));
  }

  function getMemoNoteById(noteId) {
    return state.memoNotes.find((note) => note.id === noteId) || null;
  }

  function getMemoTitle(note) {
    const title = cleanText(note && note.title);
    if (title) {
      return title;
    }
    return cleanText(String((note && note.content) || "").split(/\r?\n/)[0]) || "未命名备忘";
  }

  function getMemoDetail(note) {
    if (typeof (note && note.detail) === "string") {
      return note.detail;
    }
    const lines = String((note && note.content) || "").replace(/\r\n/g, "\n").split("\n");
    lines.shift();
    return cleanText(lines.join("\n"));
  }

  function getMemoSearchText(note) {
    return (getMemoTitle(note) + "\n" + getMemoDetail(note)).toLowerCase();
  }

  function getMemoCompletedTime(note) {
    const value = Number(note && (note.completedAt || note.updatedAt || note.createdAt));
    return Number.isFinite(value) ? value : 0;
  }

  function getPreviousWeekRange(now = new Date()) {
    // 按本地自然周（周一开始），使用日历运算跨月/跨年及夏令时，结束边界不包含本周一。
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    end.setDate(end.getDate() - (end.getDay() + 6) % 7);
    const start = new Date(end);
    start.setDate(start.getDate() - 7);
    return { start, end };
  }

  function isMemoRecentlyCompleted(note) {
    if (!note || !note.completed) {
      return false;
    }
    return Date.now() - getMemoCompletedTime(note) <= recentCompletedWindowMs;
  }

  function isMemoOverdue(note) {
    const dueAt = normalizeMemoDueAt(note && note.dueAt);
    return Boolean(dueAt && !(note && note.completed) && dueAt <= Date.now());
  }

  function isMemoDelayed(note) {
    return window.memoUtils.isDelayed(note, Date.now(), state.config?.memo?.autoDelay);
  }

  function openMemoDrawer(noteId) {
    if (memoPaper) {
      memoPaper.select(noteId);
      return;
    }
    state.selectedMemoId = noteId;
    state.memoDrawerOpen = true;
    renderMemo();
  }

  function closeMemoDrawer() {
    state.memoDrawerOpen = false;
    renderMemo();
  }

  async function autoSaveMemoFields(noteId, patch) {
    const note = getMemoNoteById(noteId);
    if (!note) {
      return false;
    }
    const nextTitle = Object.prototype.hasOwnProperty.call(patch || {}, "title") ? cleanText(patch.title) : getMemoTitle(note);
    const nextDetail = Object.prototype.hasOwnProperty.call(patch || {}, "detail") ? cleanText(patch.detail) : getMemoDetail(note);
    const nextDueAt = Object.prototype.hasOwnProperty.call(patch || {}, "dueAt") ? normalizeMemoDueAt(patch.dueAt) : normalizeMemoDueAt(note.dueAt);
    if (!nextTitle) {
      setToast("标题不能为空", true);
      return false;
    }
    if (nextTitle === getMemoTitle(note) && nextDetail === getMemoDetail(note) && nextDueAt === normalizeMemoDueAt(note.dueAt)) {
      return true;
    }
    try {
      await api.memo.updateNote(noteId, { title: nextTitle, detail: nextDetail, dueAt: nextDueAt });
    } catch (error) {
      console.error(error);
      setToast("自动保存失败：" + error.message, true);
      return false;
    }
    await loadMemo();
    renderDashboardTodo();
    renderMemoShell();
    renderMemoListView();
    setToast("已自动保存");
    return true;
  }

  async function toggleMemoNote(note) {
    await api.memo.toggleNote(note.id, !note.completed);
    if (!memoPaper) state.selectedMemoId = note.id;
    await loadMemo();
    renderMemo();
    setToast(note.completed ? "已恢复到待办" : "已完成");
  }

  async function deleteMemoNote(note) {
    if (!await confirmDialog("删除备忘", "确定删除这条备忘吗？", { danger: true, confirmText: "删除" })) {
      return;
    }
    await api.memo.deleteNote(note.id);
    if (state.selectedMemoId === note.id) {
      state.selectedMemoId = "";
      state.memoDrawerOpen = false;
    }
    await loadMemo();
    renderMemo();
    setToast("备忘已删除");
  }

  async function createMemoFromComposer(showEmptyError) {
    const title = cleanText(refs.memoInput.value);
    if (!title) {
      if (showEmptyError) {
        setToast("标题不能为空", true);
        refs.memoInput.focus();
      }
      return;
    }
    refs.memoInput.value = "";
    const selectedBeforeCreate = state.selectedMemoId;
    const drawerOpenBeforeCreate = state.memoDrawerOpen;
    try {
      const note = await api.memo.createNote({ title, detail: "", groupId: state.memoGroupId === "all" ? "" : state.memoGroupId });
      await loadMemo();
      if (state.selectedMemoId === selectedBeforeCreate && state.memoDrawerOpen === drawerOpenBeforeCreate) {
        if (memoPaper) {
          setMemoSubTab("all");
          state.memoSearch = "";
          refs.memoSearchInput.value = "";
        }
        state.selectedMemoId = note.id;
        state.memoDrawerOpen = false;
      }
      renderMemo();
      memoPaper?.created(note.id);
      setToast("备忘已创建");
    } catch (error) {
      console.error(error);
      refs.memoInput.value = title;
      refs.memoForm.hidden = false;
      setToast("创建备忘失败：" + error.message, true);
      refs.memoInput.focus();
    }
  }

  function renderMemo() {
    if (!enabled("memo")) return;
    renderDashboardTodo();
    renderMemoShell();
    renderMemoListView();
    renderMemoDrawer();
  }

  function renderMemoShell() {
    refs.memoListView.classList.add("is-active");
    refs.memoSearchLabel.hidden = false;
    const rule = window.memoUtils.autoDelay(state.config?.memo?.autoDelay);
    if (!rule.enabled && state.memoSubTab === "delayed") setMemoSubTab("all");
    memoGroupBar.update({ groups: state.memoGroups, notes: window.memoUtils.pendingNotes(state.memoNotes, Date.now(), rule), selected: state.memoGroupId });
    const grouped = state.memoNotes.filter((note) => window.memoGroups.matches(note, state.memoGroupId));
    const todo = grouped.filter((note) => !note.completed).length;
    const delayed = grouped.filter(isMemoDelayed).length;
    refs.memoSummary.textContent = "待办 " + todo + " · 完成 " + (grouped.length - todo);
    const groupName = state.memoGroups.find((group) => group.id === state.memoGroupId)?.name;
    refs.memoInput.placeholder = groupName ? "添加到「" + groupName + "」" : "新建备忘标题";
    refs.memoDelayedCount.textContent = String(delayed);
    refs.memoSubTabs.forEach((button) => {
      button.hidden = !rule.enabled && button.dataset.memoTab === "delayed";
      const isActive = button.dataset.memoTab === state.memoSubTab;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-selected", String(isActive));
    });
  }

  function renderMemoListView() {
    fillMemoList();
    // 搜索、上周筛选、分组折叠和跨窗口刷新都以本次可见列表为准。
    memoPaper?.sync();
  }

  function fillMemoList() {
    refs.memoList.replaceChildren();
    const filtered = getFilteredMemoNotes();
    const completedFilters = $("memoCompletedFilters");
    const isCompletedView = state.memoSubTab === "done";
    completedFilters.hidden = !isCompletedView;
    completedFilters.querySelectorAll("button").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.completedFilter === state.memoCompletedFilter));
    });
    const week = getPreviousWeekRange();
    const lastSunday = new Date(week.end);
    lastSunday.setDate(lastSunday.getDate() - 1);
    const formatDay = (date) => date.getFullYear() + "/" + (date.getMonth() + 1) + "/" + date.getDate();
    $("memoCompletedRange").textContent = isCompletedView && state.memoCompletedFilter === "last-week"
      ? formatDay(week.start) + " – " + formatDay(lastSunday) : "";
    if (isCompletedView && state.memoCompletedFilter === "last-week") {
      // 先复用分组和关键词筛选，再按完成时间筛选；恢复为待办的记录不会出现在结果中。
      const completed = filtered.filter((note) => note.completed && getMemoCompletedTime(note) >= week.start.getTime()
        && getMemoCompletedTime(note) < week.end.getTime())
        .sort((a, b) => getMemoCompletedTime(b) - getMemoCompletedTime(a));
      refs.memoList.append(createMemoGroup("上周完成", completed, "list", {
        emptyText: "当前分组和搜索条件下，上周没有完成的备忘"
      }));
      return;
    }
    if (state.memoSubTab === "delayed") {
      const delayed = filtered.filter(isMemoDelayed);
      if (!delayed.length) {
        refs.memoList.append(createEmpty(state.memoSearch ? "没有匹配延期任务" : "暂无延期任务"));
        return;
      }
      refs.memoList.append(createMemoGroup("延期处理", delayed, "list", {
        emptyText: "暂无延期任务"
      }));
      return;
    }
    const visible = filtered.filter((note) => !isMemoDelayed(note) && (state.memoSubTab === "done" ? note.completed : !note.completed));
    if (!visible.length) {
      refs.memoList.append(createEmpty(state.memoSearch ? "没有匹配备忘" : "还没有备忘"));
      return;
    }
    const todo = visible.filter((note) => !note.completed);
    const done = visible.filter((note) => note.completed);
    const recentDone = done.filter(isMemoRecentlyCompleted);
    const olderDone = done.filter((note) => !isMemoRecentlyCompleted(note));
    if (state.memoSubTab !== "done") { refs.memoList.append(createMemoGroup("待办", todo, "list")); return; }
    const groups = [
      createMemoGroup("3天内已完成", recentDone, "list", {
        collapsible: true,
        collapsed: !state.memoRecentDoneExpanded && !state.memoSearch.trim(),
        storageKey: memoRecentDoneExpandedStorageKey
      })
    ];
    if (olderDone.length || state.memoSearch.trim()) {
      groups.push(createMemoGroup("已完成", olderDone, "list", {
        collapsible: true,
        collapsed: !state.memoOlderDoneExpanded && !state.memoSearch.trim(),
        storageKey: memoOlderDoneExpandedStorageKey,
        emptyText: "暂无超过3天的已完成"
      }));
    }
    refs.memoList.append(...groups);
  }

  function createMemoGroup(title, notes, sourceView, options) {
    const settings = options || {};
    const isCollapsible = Boolean(settings.collapsible);
    const isCollapsed = Boolean(isCollapsible && settings.collapsed);
    const group = document.createElement("section");
    group.className = "memo-group";
    group.classList.toggle("is-collapsible", isCollapsible);
    group.classList.toggle("is-collapsed", isCollapsed);
    const head = document.createElement("div");
    head.className = "memo-group-head";
    const titleWrap = document.createElement("div");
    titleWrap.className = "memo-group-title";
    const heading = document.createElement("h3");
    heading.textContent = title;
    titleWrap.append(heading);
    if (isCollapsible) {
      const toggle = document.createElement("button");
      toggle.className = "memo-group-toggle";
      toggle.type = "button";
      toggle.textContent = isCollapsed ? "展开" : "收起";
      toggle.setAttribute("aria-expanded", String(!isCollapsed));
      toggle.addEventListener("click", () => {
        if (settings.storageKey === memoRecentDoneExpandedStorageKey) {
          state.memoRecentDoneExpanded = isCollapsed;
          window.localStorage.setItem(memoRecentDoneExpandedStorageKey, String(state.memoRecentDoneExpanded));
        } else {
          state.memoOlderDoneExpanded = isCollapsed;
          window.localStorage.setItem(memoOlderDoneExpandedStorageKey, String(state.memoOlderDoneExpanded));
        }
        renderMemoListView();
      });
      titleWrap.append(toggle);
    }
    const count = document.createElement("span");
    count.textContent = notes.length + " 条";
    count.className = "memo-group-count";
    head.append(titleWrap, count);
    group.append(head);
    if (isCollapsed) {
      return group;
    }
    if (!notes.length) {
      group.append(createEmpty(settings.emptyText || ("暂无" + title)));
      return group;
    }
    const list = document.createElement("div");
    list.className = "note-stack";
    notes.forEach((note) => list.append(createNoteItem(note, sourceView || "list")));
    group.append(list);
    return group;
  }

  function createNoteItem(note, sourceView) {
    const item = document.createElement("article");
    item.className = "note-item";
    item.classList.toggle("is-completed", note.completed);
    item.classList.toggle("is-selected", state.selectedMemoId === note.id);
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    item.setAttribute("aria-label", "打开备忘详情");
    item.addEventListener("click", () => openMemoDrawer(note.id));
    item.addEventListener("keydown", (event) => {
      if (event.target !== item || (event.key !== "Enter" && event.key !== " ")) {
        return;
      }
      event.preventDefault();
      openMemoDrawer(note.id);
    });

    const toggle = document.createElement("button");
    toggle.className = "check-button";
    toggle.type = "button";
    toggle.setAttribute("aria-label", note.completed ? "恢复待办" : "标记完成");
    toggle.addEventListener("click", async (event) => {
      event.stopPropagation();
      toggle.disabled = true;
      try {
        await toggleMemoNote(note);
      } catch (error) {
        console.error(error);
        setToast("保存失败，任务已保留：" + error.message, true);
        toggle.disabled = false;
      }
    });

    const content = document.createElement("div");
    content.className = "note-content";
    const title = document.createElement("strong");
    title.className = "note-title";
    title.textContent = getMemoTitle(note);
    if (memoPaper) {
      content.append(title, memoPaper.metadata(note));
      item.dataset.noteId = note.id;
      item.setAttribute("aria-label", getMemoTitle(note));
      item.append(toggle, content);
      if (state.memoSubTab === "delayed") item.append(memoPaper.restoreButton(note));
      return item;
    }
    const detail = document.createElement("p");
    detail.className = "note-preview";
    detail.textContent = getMemoDetail(note);
    const time = document.createElement("time");
    const timeValue = note.completed && note.completedAt ? note.completedAt : note.updatedAt;
    time.dateTime = new Date(timeValue).toISOString();
    time.textContent = (note.completed ? "完成于 " : "更新于 ") + formatTime(timeValue);
    const metaLine = document.createElement("div");
    metaLine.className = "note-meta-line";
    metaLine.append(time);
    const group = state.memoGroups.find((item) => item.id === note.groupId);
    if (group) {
      const label = document.createElement("span");
      label.textContent = group.name; label.style.color = group.color; metaLine.append(label);
    }
    if (isMemoDelayed(note)) {
      const delayed = document.createElement("span");
      delayed.className = "note-delay";
      delayed.textContent = "延期";
      metaLine.append(delayed);
    }
    const dueAt = normalizeMemoDueAt(note.dueAt);
    if (dueAt) {
      const due = document.createElement("span");
      due.className = "note-due";
      due.classList.toggle("is-overdue", isMemoOverdue(note));
      due.classList.toggle("is-done", note.completed);
      due.textContent = (isMemoOverdue(note) ? "已逾期 " : "截止 ") + formatDueTime(dueAt);
      metaLine.append(due);
    }
    content.append(title, detail, metaLine);

    item.append(toggle, content);
    return item;
  }

  function renderMemoDrawer() {
    refs.memoDrawer.replaceChildren();
    refs.memoDrawer.hidden = !state.memoDrawerOpen;
    refs.memoDrawerBackdrop.hidden = !state.memoDrawerOpen;
    refs.memoDrawer.classList.toggle("is-open", state.memoDrawerOpen);
    refs.memoDrawerBackdrop.classList.toggle("is-open", state.memoDrawerOpen);
    if (!state.memoDrawerOpen) {
      return;
    }
    const note = getMemoNoteById(state.selectedMemoId);
    if (!note) {
      state.memoDrawerOpen = false;
      renderMemoDrawer();
      return;
    }

    const head = document.createElement("div");
    head.className = "memo-drawer-head";
    const titleBlock = document.createElement("div");
    const heading = document.createElement("h3");
    heading.textContent = "备忘详情";
    const status = createPill(note.completed ? "已完成" : "待办", note.completed ? "passed" : "pending");
    titleBlock.append(heading, status);
    const close = makeButton("×", "icon-button", () => closeMemoDrawer());
    close.setAttribute("aria-label", "关闭详情");
    head.append(titleBlock, close);

    const fields = document.createElement("div");
    fields.className = "memo-drawer-fields";

    const titleField = document.createElement("label");
    titleField.className = "field";
    const titleLabel = document.createElement("span");
    titleLabel.textContent = "标题";
    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.value = getMemoTitle(note);
    titleInput.autocomplete = "off";
    titleInput.addEventListener("blur", async () => {
      const ok = await autoSaveMemoFields(note.id, { title: titleInput.value });
      if (!ok) {
        titleInput.value = getMemoTitle(getMemoNoteById(note.id) || note);
      }
    });
    titleInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        titleInput.blur();
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeMemoDrawer();
      }
    });
    titleField.append(titleLabel, titleInput);

    const dueField = document.createElement("label");
    dueField.className = "field";
    const dueLabel = document.createElement("span");
    dueLabel.textContent = "截止时间";
    const dueInput = document.createElement("input");
    dueInput.type = "datetime-local";
    dueInput.value = toDateTimeLocalValue(note.dueAt);
    let lastSavedDueValue = dueInput.value;
    async function saveDueAt() {
      if (dueInput.value === lastSavedDueValue) {
        return;
      }
      const ok = await autoSaveMemoFields(note.id, { dueAt: parseDateTimeLocalValue(dueInput.value) });
      if (ok) {
        lastSavedDueValue = dueInput.value;
        return;
      }
      const latest = getMemoNoteById(note.id) || note;
      dueInput.value = toDateTimeLocalValue(latest.dueAt);
      lastSavedDueValue = dueInput.value;
    }
    dueInput.addEventListener("change", saveDueAt);
    dueInput.addEventListener("blur", saveDueAt);
    dueInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMemoDrawer();
      }
    });
    dueField.append(dueLabel, dueInput);

    const detailField = document.createElement("label");
    detailField.className = "field";
    const detailLabel = document.createElement("span");
    detailLabel.textContent = "详情";
    const detailInput = document.createElement("textarea");
    detailInput.value = getMemoDetail(note);
    detailInput.rows = 10;
    detailInput.addEventListener("blur", () => autoSaveMemoFields(note.id, { detail: detailInput.value }));
    detailInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMemoDrawer();
      }
    });
    detailField.append(detailLabel, detailInput);
    const groupField = document.createElement("label");
    groupField.className = "field";
    const groupLabel = document.createElement("span");
    groupLabel.textContent = "分组";
    const groupSelect = document.createElement("select");
    for (const group of [{ id: "", name: "未分组" }, ...state.memoGroups]) {
      const option = document.createElement("option");
      option.value = group.id; option.textContent = group.name; groupSelect.append(option);
    }
    groupSelect.value = note.groupId || "";
    groupSelect.addEventListener("change", async () => {
      groupSelect.disabled = true;
      try {
        await api.memo.updateNote(note.id, { groupId: groupSelect.value });
        await loadMemo(); renderMemoShell(); renderMemoListView();
        setToast("分组已更新");
      } catch (error) {
        console.error(error); groupSelect.value = getMemoNoteById(note.id)?.groupId || "";
        setToast("移动失败：" + error.message, true);
      } finally { groupSelect.disabled = false; }
    });
    groupField.append(groupLabel, groupSelect);
    fields.append(titleField, groupField, dueField, detailField);

    const meta = document.createElement("dl");
    meta.className = "memo-drawer-meta";
    meta.append(
      createMetaRow("创建", formatTime(note.createdAt)),
      createMetaRow("更新", formatTime(note.updatedAt))
    );
    if (note.completed && note.completedAt) {
      meta.append(createMetaRow("完成", formatTime(note.completedAt)));
    }
    if (note.dueAt) {
      meta.append(createMetaRow("截止", formatDueTime(note.dueAt)));
    }
    if (note.deadlineNotifiedAt) {
      meta.append(createMetaRow("提醒", formatTime(note.deadlineNotifiedAt)));
    }

    const actions = document.createElement("div");
    actions.className = "memo-drawer-actions";
    const toggle = makeButton(note.completed ? "恢复待办" : "标记完成", note.completed ? "" : "pass", async () => {
      await toggleMemoNote(note);
    });
    const del = makeButton("删除", "danger", async () => {
      await deleteMemoNote(note);
    });
    actions.append(toggle, del);

    refs.memoDrawer.append(head, fields, meta, actions);
    window.requestAnimationFrame(() => {
      titleInput.focus();
      titleInput.select();
    });
  }

  function createMetaRow(label, value) {
    const wrapper = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value || "-";
    wrapper.append(dt, dd);
    return wrapper;
  }

  function renderSettings() {
    if (!state.config) {
      return;
    }
    document.querySelectorAll("[data-settings-tab]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.settingsTab === state.settingsTab);
    });
    document.querySelectorAll("[data-settings-pane]").forEach((pane) => {
      pane.classList.toggle("is-active", pane.dataset.settingsPane === state.settingsTab);
    });
    document.querySelectorAll("[data-settings-tab]").forEach((button) => {
      button.setAttribute("aria-selected", String(button.dataset.settingsTab === state.settingsTab));
      button.tabIndex = button.dataset.settingsTab === state.settingsTab ? 0 : -1;
    });
    moduleSettings?.render();
    refs.notchEnabledInput.checked = !state.config.notch || state.config.notch.enabled !== false;
    refs.previewNotchButton.disabled = !refs.notchEnabledInput.checked;
    refs.notchHoverDelayInput.value = (state.config.notch?.hoverDelayMs ?? 2000) / 1000;
    if (tools) {
      const key = state.config.shortcuts?.tools || "Alt+D";
      tools.shortcut.dataset.accelerator = key;
      tools.shortcut.value = acceleratorToDisplay(key);
    }
    const notchShortcut = state.config.shortcuts?.notch || "Alt+T";
    if (quota) {
      const key = state.config.shortcuts?.quota || "Alt+A";
      quota.shortcut.dataset.accelerator = key;
      quota.shortcut.value = acceleratorToDisplay(key);
    }
    refs.notchShortcutInput.dataset.accelerator = notchShortcut;
    refs.notchShortcutInput.value = acceleratorToDisplay(notchShortcut);

    refs.vaultPathInput.value = state.config.vaultPath;
    refs.configDataPathText.textContent = state.config.configPath || "-";
    refs.vaultRootPathText.textContent = state.config.vaultPath;
    const smokeDataPath = state.config.vaultPath + "/.personal-toolbox/smoke.json";
    const memoDataPath = state.config.vaultPath + "/.personal-toolbox/memo.json";
    refs.smokeDataPathText.textContent = smokeDataPath;
    refs.memoDataPathText.textContent = memoDataPath;
    refs.smokeDataPathTextMirror.textContent = smokeDataPath;
    refs.memoDataPathTextMirror.textContent = memoDataPath;
    refs.themeSelect.value = normalizeTheme(state.config.theme);
    refs.openAtLoginInput.checked = state.config.openAtLogin === true;
    const memoSettings = normalizeMemoSettings(state.config.memo);
    renderAutoDelay();
    refs.quickMemoEnterToSaveInput.checked = memoSettings.quickMemoEnterToSave;
    refs.quickMemoDateSeparatorInput.value = memoSettings.quickMemoDateSeparator;
    $("quickMemoGroupSeparatorInput").value = state.config.memo.quickMemoGroupSeparator || "#";
    updateQuickMemoDateSeparatorHelp();
    refs.deadlineNotifyEnabledInput.checked = memoSettings.deadlineNotify.enabled;
    refs.deadlineNotifyMacosInput.checked = memoSettings.deadlineNotify.channels.macos;
    refs.deadlineNotifyFeishuInput.checked = memoSettings.deadlineNotify.channels.feishu;
    refs.feishuWebhookInput.value = memoSettings.feishu.webhookUrl;
    refs.feishuSecretInput.value = memoSettings.feishu.secret;
    refs.feishuPushScopeSelect.value = memoSettings.feishu.pushScope;
    renderFeishuPushTimes(memoSettings.feishu.pushTimes);
    refs.feishuAutoPushInput.checked = memoSettings.feishu.enabled;

    const smokeSettings = state.smoke && state.smoke.settings ? state.smoke.settings : {};
    const smokeMarkdownFolder = smokeSettings.folder || "Smoke Tests";
    refs.smokeAutoWriteInput.checked = smokeSettings.autoWriteNotes !== false;
    refs.smokeMarkdownFolderText.textContent = joinVaultPath(smokeMarkdownFolder);

    const quickMemoShortcut = state.config.shortcuts && state.config.shortcuts.quickMemo ? state.config.shortcuts.quickMemo : "Alt+Q";
    const openMainShortcut = state.config.shortcuts && state.config.shortcuts.openMain ? state.config.shortcuts.openMain : "Alt+M";
    refs.quickMemoShortcutInput.dataset.accelerator = quickMemoShortcut;
    refs.quickMemoShortcutInput.value = acceleratorToDisplay(quickMemoShortcut);
    refs.openMainShortcutInput.dataset.accelerator = openMainShortcut;
    refs.openMainShortcutInput.value = acceleratorToDisplay(openMainShortcut);
  }

  async function saveVaultPath(vaultPath) {
    state.config = await api.config.setVaultPath(vaultPath);
    await Promise.all([loadSmoke(), loadMemo()]);
    renderAll();
    setToast("Vault 路径已保存");
  }

  async function saveShortcuts() {
    const quickMemo = refs.quickMemoShortcutInput.dataset.accelerator || "Alt+Q";
    const openMain = refs.openMainShortcutInput.dataset.accelerator || "Alt+M";
    const notch = refs.notchShortcutInput.dataset.accelerator || "Alt+T";
    const keys = { quickMemo, openMain, notch };
    if (tools) keys.tools = tools.shortcut.dataset.accelerator || "Alt+D";
    if (quota) keys.quota = quota.shortcut.dataset.accelerator || "Alt+A";
    state.config = await api.config.setShortcuts(keys);
    renderSettings();
    setToast("快捷键已保存");
  }

  async function saveTheme(theme) {
    const nextTheme = normalizeTheme(theme);
    applyTheme(nextTheme);
    state.config = await api.config.setTheme(nextTheme);
    applyTheme(state.config.theme);
    renderSettings();
    setToast("主题已切换");
  }

  async function saveOpenAtLogin(openAtLogin) {
    state.config = await api.config.setOpenAtLogin(openAtLogin === true);
    renderSettings();
    setToast(openAtLogin ? "已开启开机自启动" : "已关闭开机自启动");
  }

  function renderFeishuPushTimes(pushTimes) {
    refs.feishuPushTimesList.replaceChildren();
    normalizePushTimes(pushTimes).forEach((time) => {
      appendFeishuPushTimeInput(time);
    });
  }

  function appendFeishuPushTimeInput(value) {
    const row = document.createElement("div");
    row.className = "time-row";
    const input = document.createElement("input");
    input.className = "feishu-push-time-input";
    input.type = "time";
    input.value = normalizePushTime(value) || "09:00";
    const remove = makeButton("删除", "danger small", () => {
      if (refs.feishuPushTimesList.children.length <= 1) {
        input.value = "09:00";
        return;
      }
      row.remove();
    });
    row.append(input, remove);
    refs.feishuPushTimesList.append(row);
  }

  function getFeishuPushTimesFromSettings() {
    return normalizePushTimes(Array.from(refs.feishuPushTimesList.querySelectorAll(".feishu-push-time-input")).map((input) => input.value));
  }

  function updateQuickMemoDateSeparatorHelp() {
    const separator = refs.quickMemoDateSeparatorInput.value;
    refs.quickMemoDateSeparatorHelp.textContent = separator
      ? `示例：开发版本需求${separator}后天截止。支持 1–16 个字符，不含空格。`
      : "输入一个识别符，例如 ---、@@ 或 #；不能包含空格。";
  }

  async function saveQuickMemoDateSeparator(separator) {
    const input = refs.quickMemoDateSeparatorInput;
    const status = refs.quickMemoDateSeparatorStatus;
    if (!/^\S{1,16}$/.test(separator)) {
      input.setAttribute("aria-invalid", "true");
      status.textContent = "请输入 1–16 个字符，不能包含空格或换行";
      input.focus();
      return;
    }
    input.disabled = true;
    refs.saveQuickMemoDateSeparatorButton.disabled = true;
    refs.resetQuickMemoDateSeparatorButton.disabled = true;
    status.textContent = "保存中…";
    try {
      // 只保存本项，避免把其他设置尚未保存的输入一并提交。
      state.config = await api.config.setMemoSettings({ quickMemoDateSeparator: separator });
      input.value = state.config.memo.quickMemoDateSeparator;
      input.setAttribute("aria-invalid", "false");
      updateQuickMemoDateSeparatorHelp();
      status.textContent = "已保存，极速备忘立即使用此识别符";
    } catch (error) {
      console.error(error);
      // 保存失败保留输入，允许重试，实际识别符继续使用上次成功保存的配置。
      status.textContent = "保存失败：" + error.message;
    } finally {
      input.disabled = false;
      refs.saveQuickMemoDateSeparatorButton.disabled = false;
      refs.resetQuickMemoDateSeparatorButton.disabled = false;
    }
  }

  async function saveNotchHoverDelay() {
    const input = refs.notchHoverDelayInput;
    const status = refs.notchHoverDelayStatus;
    if (input.disabled) return;
    if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) {
      input.setAttribute("aria-invalid", "true");
      status.textContent = "请输入 0–10 秒，最多一位小数";
      input.focus();
      return;
    }
    input.disabled = true;
    refs.saveNotchHoverDelayButton.disabled = true;
    status.textContent = "保存中…";
    try {
      state.config = await api.config.setNotchHoverDelay(Math.round(input.valueAsNumber * 1000));
      input.value = state.config.notch.hoverDelayMs / 1000;
      input.setAttribute("aria-invalid", "false");
      status.textContent = "已保存，所有屏幕立即生效";
    } catch (error) {
      console.error(error);
      status.textContent = "保存失败：" + error.message;
    } finally {
      input.disabled = false;
      refs.saveNotchHoverDelayButton.disabled = false;
    }
  }

  function renderAutoDelay() {
    const rule = window.memoUtils.autoDelay(state.config?.memo?.autoDelay);
    refs.autoDelayEnabled.checked = rule.enabled;
    refs.autoDelayDays.value = rule.days;
    refs.autoDelayDays.disabled = !rule.enabled;
    refs.autoDelayHint.textContent = rule.enabled
      ? "截止时间未到的任务保留在待办中。到期后仍按最后更新时间计算。"
      : "已关闭，所有未完成任务都会显示在待办中。重新开启后按原更新时间计算。";
  }

  let delayRevision = 0;
  async function saveAutoDelay() {
    const days = refs.autoDelayDays.valueAsNumber;
    if (!window.memoUtils.validDelayDays(days)) {
      renderAutoDelay();
      setToast("请输入大于 0 的整数天数", true);
      return;
    }
    // 配置写入已串行化。失焦保存天数紧接着切换开关时，只有最后一次操作更新控件。
    const revision = ++delayRevision;
    const autoDelay = { enabled: refs.autoDelayEnabled.checked, days };
    refs.autoDelayDays.disabled = !autoDelay.enabled;
    refs.autoDelayHint.textContent = "保存中…";
    try {
      state.config = await api.config.setMemoSettings({ autoDelay });
    } catch (error) {
      if (revision === delayRevision) setToast("自动延期保存失败：" + error.message, true);
    }
    if (revision !== delayRevision) return;
    renderAutoDelay();
    renderMemo();
  }

  async function saveMemoSettingsFromSettings() {
    state.config = await api.config.setMemoSettings({
      quickMemoEnterToSave: refs.quickMemoEnterToSaveInput.checked,
      deadlineNotify: {
        enabled: refs.deadlineNotifyEnabledInput.checked,
        channels: {
          macos: refs.deadlineNotifyMacosInput.checked,
          feishu: refs.deadlineNotifyFeishuInput.checked
        }
      },
      feishu: {
        enabled: refs.feishuAutoPushInput.checked,
        webhookUrl: refs.feishuWebhookInput.value,
        secret: refs.feishuSecretInput.value,
        pushScope: refs.feishuPushScopeSelect.value,
        pushTimes: getFeishuPushTimesFromSettings()
      }
    });
    renderSettings();
    setToast("备忘录设置已保存");
  }

  async function saveSmokeSettingsFromSettings() {
    state.smoke = await api.smoke.saveSettings({
      autoWriteNotes: refs.smokeAutoWriteInput.checked
    });
    renderSettings();
    setToast("冒烟记录设置已保存");
  }

  async function importMemoNotes() {
    refs.importMemoButton.disabled = true;
    try {
      const result = await api.memo.importNotes();
      if (!result || result.canceled) {
        setToast("已取消导入");
        return;
      }
      await loadMemo();
      renderAll();
      setToast(formatMemoImportSummary(result));
    } catch (error) {
      console.error(error);
      setToast("导入备忘录失败：" + error.message, true);
    } finally {
      refs.importMemoButton.disabled = false;
    }
  }

  async function exportMemoNotes() {
    refs.exportMemoButton.disabled = true;
    try {
      const result = await api.memo.exportNotes();
      if (!result || result.canceled) {
        setToast("已取消导出");
        return;
      }
      setToast("导出完成：备忘 " + result.noteCount + " 条");
    } catch (error) {
      console.error(error);
      setToast("导出备忘录失败：" + error.message, true);
    } finally {
      refs.exportMemoButton.disabled = false;
    }
  }

  async function saveMemoImportSample() {
    refs.saveMemoSampleButton.disabled = true;
    try {
      const result = await api.memo.saveImportSample();
      if (!result || result.canceled) {
        setToast("已取消保存样例");
        return;
      }
      setToast("导入样例已保存");
    } catch (error) {
      console.error(error);
      setToast("保存导入样例失败：" + error.message, true);
    } finally {
      refs.saveMemoSampleButton.disabled = false;
    }
  }

  async function pushMemoTodosToFeishu() {
    refs.pushMemoFeishuButton.disabled = true;
    try {
      const result = await api.memo.pushToFeishu();
      if (result && result.skipped) {
        setToast("暂无可推送待办");
        return;
      }
      setToast("已推送飞书：待办 " + ((result && result.noteCount) || 0) + " 条");
    } catch (error) {
      console.error(error);
      setToast("推送飞书失败：" + error.message, true);
    } finally {
      refs.pushMemoFeishuButton.disabled = false;
    }
  }

  async function testFeishuBot() {
    refs.testFeishuBotButton.disabled = true;
    refs.saveFeishuSettingsButton.disabled = true;
    try {
      await saveMemoSettingsFromSettings();
      await api.memo.testFeishuBot();
      setToast("飞书机器人测试消息已发送");
    } catch (error) {
      console.error(error);
      setToast("测试飞书机器人失败：" + error.message, true);
    } finally {
      refs.testFeishuBotButton.disabled = false;
      refs.saveFeishuSettingsButton.disabled = false;
    }
  }

  function bindShortcutInput(input) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Tab") {
        return;
      }
      event.preventDefault();
      const accelerator = normalizeRecordedKey(event);
      if (!accelerator) {
        return;
      }
      input.dataset.accelerator = accelerator;
      input.value = acceleratorToDisplay(accelerator);
    });
    input.addEventListener("focus", () => {
      input.select();
    });
  }

  function bindEvents() {
    // 前台窗口收到的快捷键沿用录制时的物理键位，录制输入框优先处理。
    if (bridgeApi?.triggerShortcut) {
      window.addEventListener("keydown", (event) => {
        if (event.defaultPrevented || event.repeat || event.isComposing) {
          return;
        }
        const accelerator = normalizeRecordedKey(event);
        if (accelerator && Object.entries(state.config?.shortcuts || {}).some(([key, value]) =>
          value === accelerator && enabled(key === "quickMemo" ? "memo" : key))) {
          event.preventDefault();
          bridgeApi.triggerShortcut(accelerator).catch((error) => setToast(error.message, true));
        }
      });
    }
    document.querySelectorAll(".nav-button").forEach((button) => {
      button.addEventListener("click", () => {
        if (button.dataset.module === "dashboard") {
          showDashboard();
          return;
        }
        setActiveModule(button.dataset.module);
        renderShell();
      });
    });
    document.querySelectorAll("[data-settings-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        setSettingsTab(button.dataset.settingsTab);
        renderSettings();
      });
      button.addEventListener("keydown", (event) => {
        const tabs = Array.from(document.querySelectorAll("[data-settings-tab]"));
        const index = tabs.indexOf(button);
        let next;
        if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % tabs.length;
        if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = tabs.length - 1;
        if (next === undefined) return;
        event.preventDefault();
        setSettingsTab(tabs[next].dataset.settingsTab);
        renderSettings();
        tabs[next].focus();
      });
    });

    refs.textDiffLeftInput.addEventListener("input", () => {
      state.textDiff.left = refs.textDiffLeftInput.value;
      scheduleTextDiffCompare();
      renderTextDiff();
    });
    refs.textDiffRightInput.addEventListener("input", () => {
      state.textDiff.right = refs.textDiffRightInput.value;
      scheduleTextDiffCompare();
      renderTextDiff();
    });
    refs.textDiffModeSelect.addEventListener("change", updateTextDiffFromControls);
    [
      refs.textDiffIgnoreWhitespaceInput,
      refs.textDiffIgnoreCaseInput,
      refs.textDiffStripCrInput
    ].forEach((input) => {
      input.addEventListener("change", updateTextDiffFromControls);
    });
    [refs.textDiffSplitViewButton, refs.textDiffUnifiedViewButton].forEach((button) => {
      button.addEventListener("click", () => {
        state.textDiff.view = button.dataset.textDiffView === "unified" ? "unified" : "split";
        renderTextDiff();
      });
    });
    refs.swapTextDiffButton.addEventListener("click", () => {
      const previousLeft = state.textDiff.left;
      state.textDiff.left = state.textDiff.right;
      state.textDiff.right = previousLeft;
      scheduleTextDiffCompare();
      renderTextDiff();
    });
    refs.clearTextDiffButton.addEventListener("click", () => {
      window.clearTimeout(timers.get("textDiff"));
      state.textDiff.left = "";
      state.textDiff.right = "";
      state.textDiff.result = null;
      state.textDiff.error = "";
      state.textDiff.loading = false;
      state.textDiff.activeDiffIndex = -1;
      state.textDiff.requestId += 1;
      renderTextDiff();
    });
    refs.copyTextDiffButton.addEventListener("click", async () => {
      try {
        await copyTextDiffUnified();
      } catch (error) {
        console.error(error);
        setToast("复制失败：" + error.message, true);
      }
    });
    refs.textDiffPreviousButton.addEventListener("click", () => navigateTextDiff(-1));
    refs.textDiffNextButton.addEventListener("click", () => navigateTextDiff(1));
    document.addEventListener("keydown", (event) => {
      if ((!event.metaKey && !event.ctrlKey) || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) {
        return;
      }
      const target = event.target;
      if (event.isComposing || (target && typeof target.closest === "function" && target.closest("input, textarea, select, [contenteditable=\"true\"]"))) {
        return;
      }
      event.preventDefault();
      navigateTextDiff(event.key === "ArrowDown" ? 1 : -1);
    });

    refs.smokeSearchInput.addEventListener("input", () => {
      state.smokeSearch = refs.smokeSearchInput.value;
      renderSmoke();
    });

    refs.sidebarToggleButton.addEventListener("click", () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      window.localStorage.setItem("personalToolbox.sidebarCollapsed", String(state.sidebarCollapsed));
      renderShell();
    });

    refs.sceneStatusFilterButton.addEventListener("click", (event) => {
      event.stopPropagation();
      const willOpen = refs.sceneStatusFilterMenu.hidden;
      refs.sceneStatusFilterMenu.hidden = !willOpen;
      refs.sceneStatusFilterButton.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });
    refs.sceneStatusFilterMenu.addEventListener("click", (event) => {
      event.stopPropagation();
    });
    document.addEventListener("click", () => {
      if (!refs.sceneStatusFilterMenu.hidden) {
        refs.sceneStatusFilterMenu.hidden = true;
        refs.sceneStatusFilterButton.setAttribute("aria-expanded", "false");
      }
    });

    refs.smokeVersionSelect.addEventListener("change", async () => {
      try {
        state.selectedSceneIds = [];
        state.selectedCaseIds = [];
        state.sceneBulkDeleteMode = false;
        state.caseBulkDeleteMode = false;
        state.smoke = await api.smoke.selectVersion(refs.smokeVersionSelect.value);
        renderSmoke();
      } catch (error) {
        console.error(error);
        setToast("切换版本失败：" + error.message, true);
      }
    });

    refs.newVersionButton.addEventListener("click", async () => {
      try {
        await createVersionFromPrompt();
      } catch (error) {
        console.error(error);
        setToast("新建版本失败：" + error.message, true);
      }
    });

    refs.renameVersionButton.addEventListener("click", async () => {
      try {
        await renameActiveVersionFromPrompt();
      } catch (error) {
        console.error(error);
        setToast("重命名版本失败：" + error.message, true);
      }
    });

    refs.deleteVersionButton.addEventListener("click", async () => {
      try {
        await deleteActiveVersion();
      } catch (error) {
        console.error(error);
        setToast("删除版本失败：" + error.message, true);
      }
    });

    refs.importRunPlanButton.addEventListener("click", async () => {
      refs.importRunPlanButton.disabled = true;
      try {
        const result = await api.smoke.importRunPlan();
        if (!result || result.canceled) {
          setToast("已取消导入");
          return;
        }
        state.smoke = result.store;
        state.selectedSceneIds = [];
        state.selectedCaseIds = [];
        state.sceneBulkDeleteMode = false;
        state.caseBulkDeleteMode = false;
        setActiveModule("smoke");
        renderAll();
        setToast(formatImportSummary(result.summary));
      } catch (error) {
        console.error(error);
        setToast("导入失败：" + error.message, true);
      } finally {
        refs.importRunPlanButton.disabled = false;
      }
    });

    refs.exportMarkdownButton.addEventListener("click", async () => {
      refs.exportMarkdownButton.disabled = true;
      try {
        const result = await api.smoke.exportCurrentVersion();
        if (!result || result.canceled) {
          setToast("已取消导出");
          return;
        }
        setToast("导出完成：" + result.versionName + " · 场景 " + result.sceneCount + " · Case " + result.caseCount);
      } catch (error) {
        console.error(error);
        setToast("导出失败：" + error.message, true);
      } finally {
        refs.exportMarkdownButton.disabled = false;
      }
    });

    refs.todayTodoTile.addEventListener("click", () => {
      showMemoList();
    });
    refs.nextPoemButton.addEventListener("click", () => loadDailyPoem(false, true));

    refs.toggleScenesPanelButton.addEventListener("click", () => {
      state.scenesPanelCollapsed = !state.scenesPanelCollapsed;
      renderShell();
    });

    refs.newSceneButton.addEventListener("click", async () => {
      state.smoke = await api.smoke.createScene({ name: "新场景", description: "" });
      state.selectedSceneIds = [];
      state.selectedCaseIds = [];
      state.sceneBulkDeleteMode = false;
      state.caseBulkDeleteMode = false;
      renderSmoke();
    });

    refs.deleteSelectedScenesButton.addEventListener("click", async () => {
      try {
        await deleteSelectedScenes();
      } catch (error) {
        console.error(error);
        setToast("批量删除场景失败：" + error.message, true);
        renderSmokeLists();
      }
    });

    refs.newCaseButton.addEventListener("click", async () => {
      const scene = getActiveScene();
      state.smoke = await api.smoke.createCase({ sceneId: scene ? scene.id : "", title: "未命名 Case" });
      state.selectedCaseIds = [];
      state.caseBulkDeleteMode = false;
      renderSmoke();
    });

    refs.deleteSelectedCasesButton.addEventListener("click", async () => {
      try {
        await deleteSelectedCases();
      } catch (error) {
        console.error(error);
        setToast("批量删除 Case 失败：" + error.message, true);
        renderSmokeLists();
      }
    });

    refs.memoSearchInput.addEventListener("input", () => {
      state.memoSearch = refs.memoSearchInput.value;
      renderMemo();
    });
    refs.pushMemoFeishuButton.addEventListener("click", pushMemoTodosToFeishu);
    refs.memoForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      await createMemoFromComposer(true);
    });
    refs.memoInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        refs.memoForm.requestSubmit();
      }
    });
    refs.memoSubTabs.forEach((button) => {
      button.addEventListener("click", () => {
        setMemoSubTab(button.dataset.memoTab);
        renderMemo();
      });
    });
    $("memoCompletedFilters").querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", () => {
        state.memoCompletedFilter = button.dataset.completedFilter;
        renderMemoListView();
      });
    });
    refs.memoInput.addEventListener("blur", () => createMemoFromComposer(false));
    refs.memoDrawerBackdrop.addEventListener("click", closeMemoDrawer);

    refs.saveVaultPathButton.addEventListener("click", async () => {
      await saveVaultPath(refs.vaultPathInput.value);
    });
    refs.chooseVaultPathButton.addEventListener("click", async () => {
      state.config = await api.config.selectVaultPath();
      await Promise.all([loadSmoke(), loadMemo()]);
      renderAll();
      setToast("Vault 已切换");
    });
    refs.importMemoButton.addEventListener("click", importMemoNotes);
    refs.exportMemoButton.addEventListener("click", exportMemoNotes);
    refs.saveMemoSampleButton.addEventListener("click", saveMemoImportSample);
    refs.addFeishuPushTimeButton.addEventListener("click", () => {
      appendFeishuPushTimeInput("09:00");
    });
    refs.saveFeishuSettingsButton.addEventListener("click", async () => {
      refs.saveFeishuSettingsButton.disabled = true;
      try {
        await saveMemoSettingsFromSettings();
      } catch (error) {
        console.error(error);
        setToast("飞书设置保存失败：" + error.message, true);
      } finally {
        refs.saveFeishuSettingsButton.disabled = false;
      }
    });
    refs.testFeishuBotButton.addEventListener("click", testFeishuBot);
    refs.quickMemoDateSeparatorInput.addEventListener("input", () => {
      refs.quickMemoDateSeparatorInput.setAttribute("aria-invalid", "false");
      refs.quickMemoDateSeparatorStatus.textContent = "";
      updateQuickMemoDateSeparatorHelp();
    });
    refs.quickMemoDateSeparatorInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        saveQuickMemoDateSeparator(refs.quickMemoDateSeparatorInput.value);
      }
    });
    refs.saveQuickMemoDateSeparatorButton.addEventListener("click", () => saveQuickMemoDateSeparator(refs.quickMemoDateSeparatorInput.value));
    refs.resetQuickMemoDateSeparatorButton.addEventListener("click", () => saveQuickMemoDateSeparator("---"));
    refs.quickMemoEnterToSaveInput.addEventListener("change", async () => {
      try {
        await saveMemoSettingsFromSettings();
      } catch (error) {
        console.error(error);
        renderSettings();
        setToast("备忘录设置保存失败：" + error.message, true);
      }
    });
    refs.autoDelayEnabled.addEventListener("change", saveAutoDelay);
    refs.autoDelayDays.addEventListener("change", saveAutoDelay);
    refs.autoDelayDays.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        refs.autoDelayDays.blur();
      }
    });
    [refs.deadlineNotifyEnabledInput, refs.deadlineNotifyMacosInput, refs.deadlineNotifyFeishuInput].forEach((input) => {
      input.addEventListener("change", async () => {
        try {
          await saveMemoSettingsFromSettings();
        } catch (error) {
          console.error(error);
          renderSettings();
          setToast("截止提醒设置保存失败：" + error.message, true);
        }
      });
    });
    refs.themeSelect.addEventListener("change", async () => {
      const previousTheme = normalizeTheme(state.config && state.config.theme);
      try {
        await saveTheme(refs.themeSelect.value);
      } catch (error) {
        console.error(error);
        applyTheme(previousTheme);
        refs.themeSelect.value = previousTheme;
        setToast("主题保存失败：" + error.message, true);
      }
    });
    refs.openAtLoginInput.addEventListener("change", async () => {
      const previousValue = state.config && state.config.openAtLogin === true;
      try {
        await saveOpenAtLogin(refs.openAtLoginInput.checked);
      } catch (error) {
        console.error(error);
        refs.openAtLoginInput.checked = previousValue;
        setToast("开机自启动设置失败：" + error.message, true);
      }
    });
    refs.saveSmokeSettingsButton.addEventListener("click", async () => {
      try {
        await saveSmokeSettingsFromSettings();
      } catch (error) {
        console.error(error);
        setToast("冒烟记录设置保存失败：" + error.message, true);
      }
    });

    refs.notchHoverDelayInput.addEventListener("input", () => {
      refs.notchHoverDelayInput.setAttribute("aria-invalid", "false");
      refs.notchHoverDelayStatus.textContent = "";
    });
    refs.notchHoverDelayInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        saveNotchHoverDelay();
      }
    });
    refs.saveNotchHoverDelayButton.addEventListener("click", saveNotchHoverDelay);
    if (!features) refs.notchEnabledInput.addEventListener("change", async () => {
      refs.notchEnabledInput.disabled = true;
      try {
        state.config = await api.config.setNotchEnabled(refs.notchEnabledInput.checked);
        refs.previewNotchButton.disabled = !state.config.notch.enabled;
        setToast(state.config.notch.enabled ? "刘海待办已开启" : "刘海待办已关闭");
      } catch (error) {
        console.error(error);
        refs.notchEnabledInput.checked = !state.config.notch || state.config.notch.enabled !== false;
        setToast("刘海设置保存失败：" + error.message, true);
      } finally {
        refs.notchEnabledInput.disabled = false;
      }
    });
    refs.previewNotchButton.addEventListener("click", () => api.notch.toggle().catch((error) => {
      console.error(error);
      setToast("无法展开刘海：" + error.message, true);
    }));
    refs.saveNotchShortcutButton.addEventListener("click", async () => {
      try {
        await saveShortcuts();
      } catch (error) {
        console.error(error);
        setToast("快捷键保存失败：" + error.message, true);
      }
    });
    if (quota) {
      bindShortcutInput(quota.shortcut);
      quota.bind({
        enabled: () => !!state.config && enabled("quota"),
        open() { setActiveModule("quota"); renderShell(); },
        settings() { setActiveModule("settings"); setSettingsTab("shortcuts"); renderShell(); renderSettings(); quota.shortcut.focus(); },
        saveShortcuts, setToast
      });
    }
    if (tools) {
      bindShortcutInput(tools.shortcut);
      $("saveToolsShortcut").onclick = () => saveShortcuts().catch(error => setToast(error.message, true));
    }
    bindShortcutInput(refs.notchShortcutInput);
    bindShortcutInput(refs.quickMemoShortcutInput);
    bindShortcutInput(refs.openMainShortcutInput);
    refs.saveOpenMainShortcutButton.addEventListener("click", async () => {
      try {
        await saveShortcuts();
      } catch (error) {
        console.error(error);
        setToast("快捷键保存失败：" + error.message, true);
      }
    });
    refs.saveQuickMemoShortcutButton.addEventListener("click", async () => {
      try {
        await saveShortcuts();
      } catch (error) {
        console.error(error);
        setToast("快捷键保存失败：" + error.message, true);
      }
    });

    api.config.onChanged((config) => {
      applyTheme(config.theme);
    });
    api.memo.onOpenNote(async (noteId) => {
      if (!enabled("memo")) return;
      try {
        await loadMemo();
        if (!state.memoNotes.some((note) => note.id === noteId)) {
          setToast("这条备忘已不存在", true);
          return;
        }
        state.memoSearch = "";
        refs.memoSearchInput.value = "";
        setActiveModule("memo");
        renderShell();
        if (memoPaper) {
          const target = getMemoNoteById(noteId);
          if (!window.memoGroups.matches(target, state.memoGroupId)) selectMemoGroup("all");
          setMemoSubTab(target.completed ? "done" : isMemoDelayed(target) ? "delayed" : "all");
          state.memoCompletedFilter = "all";
          if (target.completed) {
            if (isMemoRecentlyCompleted(target)) state.memoRecentDoneExpanded = true;
            else state.memoOlderDoneExpanded = true;
          }
          state.selectedMemoId = noteId;
          renderMemo();
        }
        openMemoDrawer(noteId);
      } catch (error) {
        console.error(error);
        setToast("打开备忘失败：" + error.message, true);
      }
    });
    if (api.memo.onChanged) {
      api.memo.onChanged(refreshMemoFromExternalChange);
    }
  }

  const groupManager = window.createGroupManager({ api, getGroups: () => state.memoGroups, refresh: async () => { await loadMemo(); renderMemo(); } });
  function selectMemoGroup(id) {
    state.memoGroupId = id;
    window.localStorage.setItem("personalToolbox.memoGroupId", id);
  }
  const memoGroupBar = window.memoGroups.createBar($("memoGroups"), {
    onSelect(id) {
      selectMemoGroup(id);
      renderMemo();
    },
    onManage: () => groupManager.open()
  });
  const memoPaper = window.createMemoPaper?.({
    refs, state, api, getMemoNoteById, getMemoTitle, getMemoDetail, isMemoOverdue,
    toDateTimeLocalValue, parseDateTimeLocalValue, formatTime, loadMemo, renderMemo,
    toggleMemoNote, deleteMemoNote, setToast, groupManager, selectMemoGroup, confirmDialog
  });

  async function saveGroupSeparator(value) {
    const field = $("quickMemoGroupSeparatorInput");
    const status = $("groupSeparatorStatus");
    if (field.disabled) return;
    field.disabled = true;
    $("saveGroupSeparator").disabled = true;
    $("resetGroupSeparator").disabled = true;
    status.textContent = "保存中…";
    try {
      state.config = await api.config.setMemoSettings({ quickMemoGroupSeparator: value });
      field.value = state.config.memo.quickMemoGroupSeparator;
      status.textContent = "已保存，极速备忘立即生效";
    } catch (error) { console.error(error); status.textContent = "保存失败：" + error.message; }
    finally { field.disabled = false; $("saveGroupSeparator").disabled = false; $("resetGroupSeparator").disabled = false; }
  }
  $("saveGroupSeparator").addEventListener("click", () => saveGroupSeparator($("quickMemoGroupSeparatorInput").value));
  $("resetGroupSeparator").addEventListener("click", () => saveGroupSeparator("#"));
  $("quickMemoGroupSeparatorInput").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); saveGroupSeparator(event.target.value); } });
  const moduleSettings = features?.mountModules(() => state.config, applyModules, setToast);
  bindEvents();
  document.addEventListener("visibilitychange", () => {
    if (state.config) syncViewTimers();
  });
  reloadAll().then(() => api.memo.ready()).catch((error) => {
    console.error(error);
    setToast("备忘导航初始化失败：" + error.message, true);
  });
})();
