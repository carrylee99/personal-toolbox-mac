# 记性真不好 · 独立验证版

与仓库根目录的 Electron 应用「记性不好」并存，使用独立标识 com.lixuhui.true-memory，目标为 Apple Silicon 和 macOS 13 及以上。此阶段保留原版的构建和发布入口。

## 在 Mac 上构建

准备 Xcode Command Line Tools、Node.js、npm 和稳定版 Rust（1.89 及以上）。在本目录执行以下命令。

```sh
npm ci
npm run dist
```

应用位于 `target/release/bundle/macos`，临时签名的 DMG 位于仓库根目录下的 `dist`。脚本检查应用签名和磁盘映像校验和。正式对外分发需要单独处理开发者签名和公证。

## 试用

| 操作 | 新版默认快捷键 |
| --- | --- |
| 显示或隐藏主窗口 | ⌥ ⇧ M |
| 极速备忘 | ⌥ ⇧ Q |
| 刘海待办 | ⌥ ⇧ T |
| 刘海 AI 额度 | ⌥ A |

可在设置中更改。两版同时启用悬停会共用屏幕顶端的感应区，建议分别试用。关闭主窗口后快捷键和提醒仍可使用，完全退出请按 ⌘ Q。

- 设置和默认 Vault 位于 `~/Library/Application Support/com.lixuhui.true-memory/`。不会读取或迁移旧版设置，不会自动开启飞书推送或开机启动。
- 需要试用旧版备忘时，在旧版导出 JSON，在新版备忘中导入副本。两版之后独立更新。验证版会拒绝直接接管已有的旧版数据目录。
- 当前版本仍将用户填写的飞书配置保存在本机配置文件中。避免分享配置文件或数据目录。

## 代码结构

- `prepare.mjs` 生成新版页面、应用名称和图标。构建时复用原有 HTML、CSS 和 JavaScript。
- `bridge/` 适配现有桌面接口，复用分组交互、时间规则、冒烟、文本差异和诗词解析。新版运行时不需要 Node 或 Electron。
- `src/` 管理备忘、配置、目录隔离、原子写入、文件监听、通知、全局快捷键和窗口。
- `native.m` 使用 AppKit 监测指针和屏幕变化。多屏共用一个非激活面板，收起 15 秒后释放刘海内容视图。

## AI 额度管理

从侧栏进入，在「分栏」查看单个账户，在「卡片」对比多个账户。点击卡片进入详情。刘海左侧可以切换日历与额度，右侧保留当前待办筛选。关闭刘海时，额度快捷键打开主窗口的额度页。

刘海首次按「5 小时」比较 Codex 与 Antigravity 各模型组，切换到「周额度」后会记住选择。点击一行可查看两个周期的具体重置时间，并可从详情进入主窗口。没有对应周期时显示「未提供」，禁用的周期显示「不可用」。其他平台只有一个时直接显示在底部，有多个时点「其他平台」查看。

Antigravity 在刘海中默认先显示 Gemini，最后显示 Claude / GPT 共享额度。在「额度设置 → 刘海展示 → Antigravity」下取消勾选「显示 Claude / GPT 共享额度」并保存，即可在刘海列表和详情中隐藏该组。主窗口、历史记录与提醒保持不变。

点击「＋」添加平台，连接成功后直接显示首条读数。点击「一键连接」会查询本机已登录的 CLI，未检测到工具时可查看官方安装指引，安装并登录后重新检测。其他账户可从「添加其他」选择独立登录目录。连接失败不会创建空账户。名称、阈值和启用状态可在「编辑账户」中修改。只有已启用的账户会查询，默认每 5 分钟刷新。额度设置可改为手动刷新，调整提醒、免打扰时段和刘海的展示顺序。停用账户会保留缓存和历史，移除会删除这部分本地记录及对应钥匙串条目。

| 平台 | 连接方式和读数 |
| --- | --- |
| Codex | 使用已登录 ChatGPT 的 Codex CLI，通过 [App Server](https://developers.openai.com/codex/app-server/) 查询各周期额度。其他登录可指定独立的 CODEX_HOME 目录。 |
| Antigravity | 使用 [agy usage --json](https://antigravity.google/docs/cli/commands/usage/)，需要支持此命令的已登录 CLI。多个账户可分别指定独立 HOME 目录。相同配额标识和窗口只记录一次。 |
| Gemini API | [限额按项目计算](https://ai.google.dev/gemini-api/docs/rate-limits)。使用 gcloud 登录后，在「选择项目」中选取项目或手动输入 ID。需具备 [Cloud Monitoring](https://cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.timeSeries/list) 读取权限。新连接无需 API Key，已有 Key 仅用于验证模型访问。按本地日期显示项目请求数、输出 Token 和可查的限额。指定的项目应与 Key 对应。 |
| DeepSeek | 输入 Key，通过[官方余额接口](https://api-docs.deepseek.com/api/get-user-balance/) 查询可用、充值和赠送余额。按原币种的可用余额提醒。 |
| OpenCode | 单独显示 [Google AI Ultra 第三方额度](https://aistudio.google.com/docs/google-ai-plan-in-other-apps)。目前无法核实可用的官方查询接口，暂不支持新增，保留已有账户。 |

额度配置、缓存和最近 30 天的采样位于应用数据目录的 `ai-quota.json`，不随备忘导出。Key 保存在 macOS 钥匙串中。查询只使用对应的官方服务或 CLI。默认登录随 CLI 当前账户变化，多账户请分别指定登录来源，以免混入同一历史。

趋势从首次成功查询开始，每半小时保留一次末次成功读数。今日按小时、近 7 天和近 30 天按日期展示末次读数。周期额度显示已用比例，项目显示当日累计用量，余额显示实际金额。查询失败会保留最近成功值和时间。请在 macOS 通知设置中允许本应用发送提醒。
