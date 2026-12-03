# AI 谷歌书签智能整理扩展：技术重构方案 V1

状态：首轮完整方案归档，作为历史基线保留。后续编码遵循 PLAN_V1_1.md 的明确修订；图片建议见 IMAGE_SUGGESTIONS.md，不自动视为已采纳。

参考项目：`D:\Desktop\05_Development_tools\bookmark-sage-main\bookmark-sage-main`。

原始需求：面向 Chrome Web Store 发布和 GitHub 开源的轻量 Manifest V3 扩展。三类产品画像为无目录、部分目录、严格目录用户；60%/30%/10% 是产品假设，不是经验证统计。此版本归档的是讨论后的设计，而非已完成的功能声明。

## 1. 审查结论与上游取舍

已经只读审查 Manifest、后台、内容脚本、Popup、AI 工具、书签工具、README 和许可证。结论：保留产品思路、原生 fetch 和原地 move 的方向，重新搭建任务执行与恢复核心。

| 文件 | 诊断 | 取舍 |
| --- | --- | --- |
| manifest.json | MV3 已有，但使用 all_urls、全站内容脚本和网页可访问图标资源 | 重写权限和入口 |
| src/content/content.js | 悬浮球、样式、拖动监听、收藏状态检查、广播处理 | 整体删除 |
| src/background/background.js | 标签页加载监听、第二条自动注入、全页广播、AI 与写入混杂 | 拆分重写 |
| src/utils/bookmarks.js | 递归遍历和 move 方向正确，但缺少可靠错误传播与位置恢复 | 复用少量遍历思路，重写 API 封装 |
| src/utils/ai.js | 原生 fetch 轻量；Base URL 拼接、输出校验和错误策略不完整 | 重写兼容客户端 |
| src/popup/popup.js | 设置、快存和长任务混合；进度不可恢复 | 拆分用途 |
| src/popup/popup.html / popup.css | 简单表单可参考；独立 CSS 未接入，末尾又隐藏进度 | 重做 UI |
| assets/icon*.png | 技术上可用 | 发布前确认署名、品牌，建议换新图标 |
| README / LICENSE | README 声称 MIT，实际 LICENSE 为 Apache-2.0 | 公开发布前统一并保留适用上游声明 |

### 具体缺陷

1. Manifest 内容脚本与 background.js:130 附近 tabs.onUpdated + executeScript 构成两条自动注入路径，必须同时移除。
2. background.js:143 附近书签变化会查询所有标签页并广播，页面重新检查与更新悬浮球；必须移除。
3. content.js 直接赋值 document.onmousemove/onmouseup，可能覆盖网页现有属性处理函数。
4. background.js:285 附近按 batch[j] 对应 AI 第 j 项，漏项或乱序会错移；必须使用显式标识映射。
5. isOrganizing/shouldStop、任务进度只在内存；Worker 回收后丢失。
6. 通过单个长消息等待整个任务，不适合 Popup 关闭与 MV3 中断。
7. 固定每批 5 条串行，无并发配置、超时、取消、限流退避和批次重试。
8. 没有整理前自动备份、操作日志、可靠回滚。
9. 单页 Prompt 允许 newPath，模型可直接触发建目录。
10. 用路径字符串作为目录身份，遇到同名目录、斜杠名称和改名容易失效。
11. 新目录从固定 ID '1' 开始，假设了根目录和存储位置。
12. 部分 API 回调不检查 runtime.lastError。
13. Base URL 一律追加 /v1/chat/completions，可能重复版本路径或破坏 Gemini 地址。
14. 固定 response_format、temperature 等参数，没有供应商能力适配。
15. 完整页面信息与模型结果写日志，不适合公开发行。
16. Popup 读取 progress.logs.slice()，后台进度对象没有提供 logs。
17. await saveSettings() 不能等待实际完成，因为原函数不返回写入完成 Promise。

## 2. 架构红线与可验证边界

- 不声明常驻 content_scripts，不向普通网页自动注入 JS/CSS、DOM 或监听器。
- 不监听 tabs.onUpdated、导航或普通书签变化来调用 AI。
- 不使用定时轮询、空消息、保活心跳和隐藏常驻页面。
- Service Worker 仅执行事件触发的有界步骤，状态持久化。
- 用户主动触发时，activeTab + scripting 只读主框架 title、URL、meta description；必要时回退 og:description。
- 不读取正文、不遍历重型 DOM、不进入 iframe、不注册页面监听器。
- 不能声称安装扩展后的整个浏览器内存严格为零；承诺普通页面无自动注入和业务开销，Worker 可正常休眠。

Chrome 通常在 Worker 闲置约 30 秒后终止它，长任务和等待也可能触发终止。设计不依赖常驻全局变量。

## 3. V1 技术选型与原目录规划

TypeScript、原生 DOM/CSS、轻量构建、原生 fetch。不引入完整模型 SDK、React、组件库、向量数据库、网页爬虫或本地模型运行时。

V1 原始职责规划（此处作为历史记录；已被 V1.1 的合并结构替代）：

```text
src/
  background/  service-worker, quick-save, task-runner
  bookmarks/   repository, tree, scope, policy
  organize/    planner, plan-validator, executor, rollback
  ai/          client, providers, prompts, schemas, scheduler
  backup/      snapshot, netscape-html, download
  storage/     settings, task-store, journal, migrations
  capture/     metadata
  ui/          popup, organizer, options, shared
  shared/      messages, types, validation
tests/         fixtures, unit, integration
docs/          architecture, privacy, recovery
```

Popup 用于单页快存；独立扩展页用于批量整理；Options 用于模型、权限和默认策略。后台只做可信消息路由、有界 AI 请求与受控写入。

## 4. Manifest 与最小权限

| 权限 | 申请方式 | 用途 |
| --- | --- | --- |
| bookmarks | 必需 | 读取、创建书签及原地移动 |
| storage | 必需 | 设置、快照、任务与日志 |
| activeTab | 必需 | 用户触发后临时访问当前页 |
| scripting | 必需 | 一次性 meta 提取 |
| contextMenus | 必需 | 网页右键快存 |
| downloads | 可选，首次批量整理申请 | 物理备份 |
| AI API origin | 可选，用户配置时申请 | 访问实际供应商 |

不申请 tabs、history、cookies、webRequest、notifications、alarms、offscreen、debugger、unlimitedStorage。

minimum_chrome_version 为 134，以 folderType/syncing 区分系统目录、账号与本地存储；同类型根可能出现多个实例。不能写死根 ID。受管理节点和其后代不可写。

optional_host_permissions 的 https://*/* 仅声明运行时申请能力；用户配置服务时只申请实际 origin，不一次申请全站范围。不使用强制 host_permissions、不使用 web_accessible_resources。

commands._execute_action 默认 Alt+S，仅 Chrome 获得焦点时有效。操作系统全局快捷键的默认组合受 Chrome 限制，不默认启用。UI 代码全部本地打包，CSP 禁止远程脚本和 eval。

## 5. 核心数据与信任边界

AI 只能提出建议，不能直接调用 Chrome API。

| 数据 | 内容 |
| --- | --- |
| 书签索引 | 原生 ID、标题、URL、parentId、index、dateAdded |
| 目录索引 | 原生 ID、完整显示路径、所属根、可写性 |
| AI 分类 | 短书签编号、短目录编号、评分、跨界标志、简短理由 |
| 执行计划 | 原位置、目标目录、模式、锁定策略、版本 |
| 操作记录 | 操作 ID、执行前状态、预期结果、实际结果、状态 |

V1 原计划使用 B001/F001；此项已由 V1.1 改成 b1/f1。映射只在本地保存，路径和 URL 不作为身份依据。

校验拒绝未知书签、重复结果、未知目录、错误类型、超长字段、非法评分，以及锁定模式的建目录/改名/删除意图。缺项单独重试或待核对，不按数组下标猜测。

## 6. 扫描与模式分流

打开整理页时按需 getTree，一次扫描后统计：总链接、可整理链接、根散落、目录数、近 7/30 天新增及可用目录数。只推荐 A/B，不自动替用户选择。

### 模式 A：智能建库

1. 用户选择散落链接范围、创建位置。
2. 完成双重备份。
3. 分批提取主题，再分层合并为全局统一目录草案，防止每批产生近义目录。
4. 初始建议约 8–12 个一级目录、最多两级，可调整。
5. UI 编辑尚未创建的草案，可改名、合并和删除；删除草案必须重新归类其书签。
6. 用户确定目录后，按最终候选目录完成分类。
7. 预览所有移动计划，重新校验原树是否变化。
8. 确认后才创建草案目录，并原地移动链接。

临时目录编号与真实 ID 分离。不自动删除、重命名或合并现有目录。无目录用户的“待核对”也作为草案明确确认。

### 模式 B：增量与锁定

“待整理链接范围”和“可归入目录范围”分开。只在用户允许的目录池内分类。

| 范围 | 定义 |
| --- | --- |
| 仅散落 | 可写书签栏/其他书签系统根下的直接链接 |
| 最近新增 | 所选范围 dateAdded 落入 7 天、30 天或自定义区间的链接 |
| 全量核对 | 所选范围内全部可整理链接，含已分类链接 |

dateAdded 表示创建，不把最近移动当新增；自定义日期按本地时区解释并转毫秒。缺失时间单独报告。自建外层容器下的散落链接不是系统根散落，未来可明确增加单独的“所选容器直属链接”选项。

目录锁定默认开启，三层控制：Prompt 仅返回候选编号；校验器检查候选白名单；执行器只允许 move 现有书签。关闭锁定也不直接让模型写入，须走目录草案确认流程。

兜底必须绑定现有、可写的原生目录 ID；名称仅用于搜索。模糊、低评分、跨界归入兜底；目录被删除立即阻止执行，不自动重建。

评分是模型自报信号，不是校准后的正确概率。

用户截图的推荐配置：模式 B、锁定开启、选定 01–09 及允许子目录、现有 99 待核对兜底、先散落、单页手动回车、禁止自动建/改/删目录。

## 7. 备份与原地写入

点击开始整理立即备份，任何书签移动发生前必须双重成功。

### 两份不同用途的备份

- Netscape HTML：完整目录和链接的本地物理应急副本。
- storage.local 快照与操作状态：基于原生 ID 的原地恢复依据。

快照包括 id/parentId/index、标题、URL、dateAdded、所有父目录完整子节点顺序、目录信息、任务 ID、版本、范围、树指纹、本次创建目录以及操作状态。

HTML 在已打开的整理页面内存中生成 Blob URL，通过 downloads.download 下载到 `AI-Bookmark-Backups/bookmarks-时间-任务号.html`，不覆盖旧文件。下载完成再释放 Blob URL。取得 download ID 不等于下载完成，需确认 complete。

快照或下载失败、权限被拒绝均不允许移动。尽力静默，不绕过浏览器安全或企业策略。HTML 不包含完整 Chrome favicon 数据，不是完整配置备份；不把导出再导入作为撤销方案。

storage.local 默认约 10 MiB，事先估算容量。V1 未规定份数，已由 V1.1 补充最多两份。

### 执行机制

只对原有书签调用 bookmarks.move(id, {parentId,index})，不删除后重建、不修改标题/URL，保留原节点身份和添加时间。favicon 缓存由 Chrome 管理。

AI 请求可以并发；书签写入串行。写入前记录意图 → 重读源/目标 → 校验 → 移动 → 读取实际结果 → 记完成。若调用成功但日志未完成就崩溃，下次先核对实际位置，避免重复执行。

创建目录也需处理调用成功但未记账的情况；无法与外部同名创建区分则暂停。多窗口互斥和版本防重不能只依赖内存布尔值。

预览后若原树变化，旧计划失效或重新确认并更新对应备份；不在旧快照上擅自覆盖新变化。

## 8. 回滚与冲突边界

V1 完整目标：先恢复所有已移动书签的 parentId，再按父目录完整子节点顺序恢复 index；不是简单反向 move。

模式 A 只能清理本次创建且仍为空、无外部修改冲突的目录，不递归强删。

| 情况 | 处理 |
| --- | --- |
| 节点与原父目录均存在且无冲突 | 自动恢复位置和顺序 |
| 后来新增书签 | 保留并检查顺序影响 |
| 原书签被删除 | 报告缺失，不重建 |
| 原父目录被删除 | 报告冲突，不猜同名替代 |
| 用户后来手动移动 | 标记冲突，不直接覆盖 |
| 新目录后来有其他内容 | 保留，不删除 |
| 回滚中断 | 根据状态继续 |

Chrome 没有整树事务，也锁不住 Sync/其他扩展。一键是启动安全恢复，不是无条件覆盖后续变化。基础恢复与完整两阶段恢复的交付范围由 V1.1 区分。

## 9. 单页快存

Popup、网页右键与 Alt+S 汇入同一业务链：记录触发标签页身份 → 查重 → 标题/URL/description → 读取允许目录 → AI → 校验 → 推荐与手动微调 → 回车或已启用的高评分静默规则 → 再查目标与重复 → create。

单次提取只读主框架 title、location、meta description/og:description，限制长度；受限页面降级为能取得的 title/URL，不加权限绕过。右键保留触发事件的 tab 身份，避免切页收藏错页面。

右键可 action.openPopup，失败则保留待处理项并提示用户打开扩展。高评分静默默认关闭；必须满足有效目录、完整结果、非跨界、无重复等条件；模型失败回到手选。

立即显示反馈是目标；远程模型完整分类不能承诺 1 秒。已确认页面缓存可更快，其他按供应商记录 p50/p95，不用未完成结果执行静默收藏。

## 10. 模型兼容与调度

| 供应商 | Base URL | 补充路径 |
| --- | --- | --- |
| OpenAI | https://api.openai.com/v1 | /chat/completions |
| DeepSeek | https://api.deepseek.com | /chat/completions |
| Gemini | https://generativelanguage.googleapis.com/v1beta/openai | /chat/completions |
| 硅基流动 | https://api.siliconflow.cn/v1 | /chat/completions |
| 自定义 | 用户输入 | 明确预览最终地址 |

模型预设可编辑；按版本维护，不远程下载代码。能力配置处理 JSON Schema/JSON Object、temperature、输出 token 参数及快速模式差异。连接测试只发合成示例，不发真实书签。

建议初值：Batch Size 20、并发 2、写入并发 1、请求总超时约 25 秒、可恢复错误最多重试 3 次；随实测调整并服从上下文/输出预算。

| 错误 | 策略 |
| --- | --- |
| 429 | Retry-After 优先、降低并发 |
| 网络/部分 5xx | 指数退避和随机抖动 |
| 超时 | 有限重试或缩小批次 |
| 401/403 | 停止并检查 Key/权限/余额 |
| 参数不兼容 | 明确错误或已有能力降级 |
| JSON 截断/结构错误 | 有限修复或重试，失败项不执行 |
| 无效目录编号 | 拦截，不进入 Chrome 写入 |

长退避保存 nextRetryAt，由已打开整理页到时派发真实请求，不让 Worker 空等保活。暂停停止派发并取消可取消请求；保留分析结果但未经确认不写入。恢复只处理未完成部分。

进度区分分析、待核对、移动、保持原位、失败/冲突。UI 先读持久状态再订阅，不依赖最后一条瞬时消息。

## 11. 生命周期的三项已确认取舍

1. 批量页面可放后台标签页，关闭后不派发新步骤；已接收短步骤可收尾。状态在每步持久化，不依赖 unload。再次打开由用户继续。首版不承诺关闭全部界面仍跑完整任务。
2. Alt+S 是浏览器内快捷键；不承诺远程 AI 完整结果必定在 1 秒返回。
3. 用户的 01–09/99 体系默认模式 B + 锁定 + 现有 99 待核对 + 手动确认。

## 12. 隐私与发行

- Key 不进入日志、HTML、诊断导出或 Git；V1 默认会话保存，跨重启记住由用户选择。
- 本地持久存储不是操作系统密钥保险箱。
- 批量不抓取目标网站，只发标题/URL 等已有信息。
- V1 原默认移除所有 URL 查询与锚点；已由 V1.1 改成仅追踪参数+锚点，并提供严格开关。
- 提供私人目录排除，用户的“账号与个人入口”可不纳入分析。
- 首次说明发送的数据、供应商、可能费用；上架需隐私披露。
- AI 和网页文本都不可信，不能未经转义进入 innerHTML；描述内指令不改变策略。
- 请求不带网页 cookies，不跟随未授权跨 origin 重定向。
- 所有可执行代码本地打包，无远程脚本、eval、隐藏保活。

## 13. 验收与后续交付

| 验收项 | 标准 |
| --- | --- |
| 普通浏览 | 无自动脚本、DOM/CSS 或 AI 网络请求 |
| 空闲 | 关闭开发者工具后 Worker 可休眠 |
| 无目录画像 | 可编辑建库草案（后续模式 A） |
| 增量画像 | 原目录结构不变 |
| 强体系画像 | 模型新目录意图也被代码拦截 |
| 模型异常 | 乱序/漏项/重复不发生错移 |
| 原地移动 | ID/URL/标题/dateAdded 不变 |
| 无冲突完整回滚 | parentId 和完整顺序一致 |
| 中断 | 任意写入步骤后可核对恢复 |
| 外部变化 | 检出冲突并保留后续修改 |
| 备份失败 | 不发生未备份移动 |
| 大规模 | 分批、受控渲染、有限日志 |

编码前已获用户确认整体架构与三项取舍；本轮新增明确修订见下一文档。

## 官方技术参考

- https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
- https://developer.chrome.com/docs/extensions/reference/api/bookmarks
- https://developer.chrome.com/docs/extensions/reference/api/permissions
- https://developer.chrome.com/docs/extensions/reference/api/downloads
- https://developer.chrome.com/docs/extensions/reference/api/storage
- https://developer.chrome.com/docs/extensions/reference/api/commands
- https://developer.chrome.com/docs/extensions/reference/api/action
- https://developer.chrome.com/docs/webstore/program-policies/user-data-faq
- https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create
- https://api-docs.deepseek.com/
- https://ai.google.dev/gemini-api/docs/openai
- https://docs.siliconflow.cn/en/api-reference/chat-completions/chat-completions
