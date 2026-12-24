# 开发日志

倒序记录。每日完成必须有源码/测试增量和门禁证据；纯日志或阻塞说明不推进 ROADMAP。

## 2026-12-24 — Day 15：每日幂等门禁与归档

- **实质增量**：scripts/daily-status.mjs 与 npm run daily:status 固化只读每日状态检查；以 America/Los_Angeles（含夏令时）确定日期和 09:00 开始条件，核对 15 天顺序、勾选、实质源码/测试提交、Roadmap-Day / Dev-Date 与日期日志。今日完成不推进，先前未同步先返回 SYNC_REQUIRED；脏目录、记录冲突、重复开发或缓存远端缺失/分叉返回 BLOCKED。15 天全部完成且缓存同步一致返回 COMPLETE，不制造新业务代码或提交。
- **单测增量**：tests/daily-status.test.mjs 新增 16 项 Node 测试，仅创建临时合成 Git 仓库，覆盖 Pacific 日界线/夏令时、今日完成与重复运行零写入、仅文档不算完成、日志/checkbox/日期不一致、缺失每日字段、重复 Day、跳日/畸形路线图、用户改动保留、未推送/远端缓存缺失及分叉、15 天结束、仓库不可用、子目录与 CLI 入口。初次定向测试发现临时分支切换删除空 src 目录，已修正夹具创建目录；最终完整门禁全部通过。
- **实际门禁**：本机当日约 09:04–09:06，npm run check 返回 0（TypeScript、Chromium 构建、全量 115 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、16 文件共 351 项 Vitest）；git diff --check 通过。输出保存在忽略目录 artifacts/day15-check.log、artifacts/day15-unit.log。未读真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。
- **同步与归档流程**：09:02 PST 启动，起始工作区干净、非交互 fetch 后 HEAD 与 origin/main 一致、今日无开发提交；本轮仅推进 Day 15。显式暂存六个当日文件，终端语义化提交带 Roadmap-Day: 15 与 Dev-Date: 2026-12-24，随后非交互真实 push 并独立核对 HEAD、origin/main、远端 main SHA；全部完成后通过任务管理接口停止原定时任务。最终同步及任务停止结果以执行回执为准，本日志不预先替代其成功证据。
- **边界与遗留**：扩展保持 v0.5.1、流程规范 v0.1，业务源码未改，锁定、b*/f*、隐私、预览、备份及回滚不变。状态命令只审计文件/历史记录，不能证明真实模型准确率或替代测试证据；origin/main 仅读本地缓存，不 fetch/push，不冒称真实远端同步。调度停止依赖任务管理接口，不由脚本修改私有配置。15 天路线图至此完成，不再为每日活跃度产生后续空提交；运行说明归档于 AUTOMATION_SETUP。

## 2026-12-23 — Day 14：API/网页协议对照回归

- **实质增量**：tests/vitest/protocol-comparison.test.mjs 新增 42 项共同矩阵与交叉对照测试，同组合成书签覆盖 A/B × API/网页。现有实现全部通过，无需修改业务源码。
- **语义与协议**：四条路径检查 CLASSIFICATION_RULES 共用及输入短编号；正常乱序与低分/模糊结果按原生身份归位，两渠道完整 moves 和 fallbackReason 对照一致。API 仍仅接收 recommendations，网页仍校验 taskId/version/batch/assignments；API 附加任务/版本字段拒绝，网页错任务/版本拒绝，双方封装混用拒绝。
- **安全场景**：缺项、非法 f99、重复书签身份、模型附带执行 code 字段、单边代码块均不能生成完成计划；完整 BOM/代码块清理后同样保持校验。恶意标题保留在数据消息中，不拼入 API 系统指令，脱敏 URL 保留功能参数并移除跟踪参数和片段。失败时 API 保持未完成并记录批次错误，网页保持原任务不变，所有场景零原生书签写入并保留快照。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:05–09:06，npm run check 返回 0（TypeScript、Chromium 构建、全量 99 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、16 个文件共 351 项 Vitest）；git diff --check 通过。仅用合成树、模拟网络和测试凭据，未读取真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。忽略目录 artifacts/day14-check.log、artifacts/day14-unit.log 保留输出。
- **同步流程**：09:04 PST 核对启动，工作区干净、fetch 后 HEAD 与 origin/main 一致，今日无既有开发提交。显式暂存测试及两份进度文档，终端语义化提交并非交互真实 push 后独立核对 HEAD、origin/main 与远端 main。本轮有实质协议测试增量，不是普通文档提交。
- **边界与遗留**：扩展保持 v0.5.1、流程规范 v0.1；锁定、b*/f*、隐私、预览、备份和回滚不变。测试验证请求隔离与本地协议校验，不证明真实模型会抵御全部注入或具有更高分类准确率。每日幂等门禁归档按 Day 15 实施，本轮不提前推进。

## 2026-12-22 — Day 13：两阶段撤销保护回归

- **实质增量**：tests/vitest/rollback-protection.test.mjs 新增 10 项既有回滚引擎故障测试；全部场景通过，无需新增引擎或修改业务源码。
- **用户改动保护**：撤销前改名/移动自有目录、在子目录内后加书签或子目录时，原书签归位且保留用户内容与必要的非空祖先目录，报告跳过项。待删除意图已持久化后再新增内容、改名或移动目录，恢复执行明确拒绝，零额外删除/写入，不覆盖用户变化或任务断点。
- **阶段与恢复**：每次删除前核对全部原书签已恢复位置和兄弟顺序，确认子目录先于父目录、容器最后删除；每一步新建 CoreStore 模拟 Worker 重启仍可结束。原生撤销移动/删除成功但持久化 checkpoint 失败时，重载后识别已完成操作，不重复执行，原始快照始终保留。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:01，npm run check 返回 0（TypeScript、Chromium 构建、全量 99 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、15 个文件共 309 项 Vitest）；git diff --check 通过。测试仅用合成书签树和内存存储故障，不读取真实书签或 Key，不调用付费模型，不下载或运行本地 Playwright。忽略目录 artifacts/day13-check.log、artifacts/day13-unit.log 保留输出。
- **调度与同步**：08:59 PST 提前唤醒，先只读核对并等待，09:00 后新增测试。起始工作区干净，fetch 后 HEAD 与 origin/main 一致，今日无开发提交。显式暂存测试及两份进度文档，终端语义化提交并非交互真实 push 后独立核对 HEAD、origin/main 与远端 main；本轮有实质测试增量，不是普通文档提交。
- **边界与遗留**：扩展保持 v0.5.1、规范 v0.1；锁定、b*/f*、隐私、预览、备份和两阶段撤销顺序不变。测试不证明真实模型准确率；API/网页协议对照按 Day 14 实施，本轮不提前推进。

## 2026-12-21 — Day 12：预览展示建议、最终位置和短原因

- **实质改动**：ui.ts 预览分别展示原位置、推荐位置和最终位置，按已存 fallbackReason 显示采纳建议、模型模糊、低于分类门槛或模型选择待核对；无诊断的旧任务显示未记录，不从评分猜原因。organizer.html 增加最终位置、分类原因表头，locales.json 补齐七个新文案的六语翻译。
- **单测增量**：tests/organizer-preview.test.mjs 新增 12 项实际编译 ui.js 的 DOM 测试，覆盖 A/B × 六语、推荐/最终路径区分、四种原因、旧任务兼容、101 条分页以及不可信标题仅作 textContent。预览和翻页只允许 GET_STATE/TASK_GET 读取请求，任务不变，不发执行/写入命令。DOM 夹具不等同真实浏览器排版验证。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:05–09:06，npm run check 返回 0（TypeScript、Chromium 构建、全量 99 项 Node，含 12 项新增 DOM）；npm run test:unit 返回 0（Chromium/Firefox 双构建、14 个文件共 299 项 Vitest，含六语字典键及 UI 文案完整性校验）；git diff --check 通过。只使用合成任务/书签与模拟后台，未读取真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。忽略目录 artifacts/day12-check.log 和 artifacts/day12-unit.log 保留输出。
- **同步流程**：当前 09:03 PST 执行，启动工作区干净、fetch 后 HEAD 与 origin/main 一致，今日无开发提交。早上 06:44 的提前唤醒未开发，本轮按当前日期执行第一个未勾选 Day，不补造前一天提交。显式暂存当日文件、终端语义化提交并非交互真实 push 后独立核对 HEAD、origin/main 与远端 main。
- **边界与遗留**：扩展保持 v0.5.1、规范 v0.1；目录锁定、b*/f*、版本、隐私、确认/备份顺序和回滚引擎不变。未校准真实模型准确率；回滚保护按 Day 13 执行，本轮不提前推进。

## 2026-12-19 — Day 11：失效书签与外部改动

- **实质增量**：tests/vitest/stale-plans.test.mjs 新增 18 项故障回归，验证 organize/build-library 既有 fingerprint 门禁与断点恢复；场景全部符合要求，本轮无需修改业务源码。
- **冲突覆盖**：A/B × 分析/执行阶段分别覆盖源书签消失、目标被删、目标转托管、源被用户移动。分析同时检查 API 入口（零模型请求）与网页接收器拒绝旧结果，执行检查重复尝试仍拒绝且零额外 create/move/remove。A 执行测试在合法创建自有草案目录后删除/托管实际映射目标，确认不会猜位置或重建目录；所有场景保留原始快照、baseline 与未完成状态，不覆盖外部变化。
- **恢复覆盖**：仅在测试中手动精确恢复合成树的外部移动，再用新 CoreStore 重载持久化任务；A/B 均只对每个计划书签移动一次，原生 ID 唯一，不重复创建目录、不删除节点，原始快照和 baseline 保留。未增加真实书签自动恢复或猜测目标行为。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:04，npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、14 个文件共 299 项 Vitest）；git diff --check 通过。仅使用合成树、模拟请求和测试凭据，未读取真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。本机忽略目录 artifacts/day11-check.log、artifacts/day11-unit.log 保留输出。
- **同步流程**：09:02 PST 唤醒核对，起始工作区干净、fetch 后本地与 origin/main 一致，今日无既有开发提交。显式暂存本轮测试及两份进度文档，终端语义化提交、非交互真实 push 后独立核对 HEAD、origin/main 与远端 main，不把 dry-run 当成功。本提交有实质故障测试增量，不是普通文档或环境验收提交。
- **边界与遗留**：扩展继续 v0.5.1、流程规范 v0.1；目录锁定、b*/f*、隐私、预览、备份和回滚引擎不变。测试证明已覆盖场景的保护，不证明真实模型准确率；预览短原因展示按 Day 12 实施，本轮不提前推进。

## 2026-12-18 — Day 10：重复 URL 与身份回归

- **实质增量**：tests/vitest/bookmark-identities.test.mjs 新增 20 项回归。核验 bookmarks.ts/policy.ts 已按原生 ID 区分书签，同 URL 不同 ID 是独立书签，短编号按输入身份绑定而非按 URL 去重；现有行为符合要求，本轮不修改业务源码，不新增自动去重/删除功能。
- **覆盖场景**：同 URL 两条保留不同日期、位置与 b* 别名；乱序输出分别映射到不同目录。重复 b1（含 B1/首尾空白归一化）与重复原生输入身份拒绝；原生 ID 与其他书签/目录/根节点碰撞时扫描及 A/B 任务启动均停止，不产生任务或快照。A/B × API/网页覆盖完全相同 URL、不同功能查询参数、严格隐私清理后 URL 相同三种情形，仍保留两个身份；快照保留原始 URL/日期，预览不创建、移动或删除合成书签。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:01，npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、13 个文件共 281 项 Vitest）；git diff --check 通过。使用合成树和模拟响应，未读取真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。本机忽略目录 artifacts/day10-check.log、artifacts/day10-unit.log 保留输出。
- **调度与同步**：08:58 PST 提前唤醒，先只读核对并等待到 09:00 后写入测试。起始工作区干净，fetch 后 HEAD 与 origin/main 一致，今日无既有开发提交。显式暂存测试和两份进度文档，终端语义化提交、非交互真实 push 后独立核对远端 main、origin/main 与 HEAD，不把 dry-run 当成功。本提交有实质测试增量，属于 Day 10 开发，不是普通文档或环境验收提交。
- **边界与遗留**：版本继续 v0.5.1，流程规范 v0.1；目录锁定、b*/f*、隐私、预览、备份及回滚不变。此为批量整理身份测试，不改变 Quick Save 既有重复 URL 保护，不证明模型准确率；失效书签/外部改动保护按 Day 11 执行，本轮不提前推进。

## 2026-12-17 — Day 9：显式草案合并的重映射保护

- **实质改动**：build-library.ts 新增纯函数 mergeLibraryPlan，复用草案前后校验；用户明确合并时只移除源目录，将其子目录父引用迁移到目标，保留子目录短编号和名称。ui.ts 原合并按钮接入此操作（原来与删除共用移除整个子树逻辑）；错误通过既有 safely 显示，确认后只改编辑中的草案，仍通过保存/锁定提交。
- **保护与版本**：拒绝未知源/目标、源为兜底、自身/子目录目标、原方案循环/超深，以及迁移后超深或 NFC 重名；不自动合并同名子目录，不改真实目录。保存沿用 editLibrary 升版本、清空 library/web assignments、completed、moves 并重置批次，旧 API/网页结果继续受版本门禁阻断。纯函数不自增版本，未保存的编辑不提前改持久化任务。
- **新增单测**：tests/vitest/draft-merges.test.mjs 共 16 项，覆盖父目录合并迁移、同名不同父叶目录的显式操作、叶合并到父、兜底接收/不可移除、未知身份、自身/子目录、循环/超深、规范化重名、输入不变性。API/网页保存后版本递增、映射清空与旧结果拒绝；挂起的 API 响应在合并保存后不能恢复旧映射，合成原生书签树无创建/移动。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:01–09:02，npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、12 个文件共 261 项 Vitest）；git diff --check 通过。仅使用合成树、模拟网络及测试凭据，未读取真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。本机忽略目录 artifacts/day09-check.log、artifacts/day09-unit.log 保留输出。
- **调度与同步**：本次 08:58 PST 提前唤醒，先只读核对并等待，09:00 后开发。起始工作区干净、fetch 后 HEAD 与 origin/main 一致，今日无既有开发提交。显式暂存本轮文件，终端语义化提交、非交互真实 push 后独立核对远端 main、origin/main 与 HEAD，不把 dry-run 当成功。
- **边界与遗留**：目录锁定、b*/f*、隐私、预览、双备份与回滚引擎不变；扩展保持 v0.5.1、规范 v0.1。合并只作用于草案且必须明确选择，真实分类准确率未评估；同 URL 身份回归按 Day 10 实施，本轮不提前推进。

## 2026-12-16 — Day 8：草案目录名校验

- **实质改动**：build-library.ts 的 folderTitle 明确拒绝非字符串、空白、C0/C1 控制字符、仅含 Unicode 默认可忽略字符/空白/盲文空格的名称；保留既有 trim 与 100 个 UTF-16 单元长度上限。同父草案重名比较采用 NFC，发现预组合/组合字符等规范等价名称，返回名称本身不强制 NFC 改写。
- **范围与保护**：仅校验拟建草案/容器及既有调用该函数的模型主题，不读取或改名真实目录。多语、emoji（含 ZWJ）、浏览器允许的标点、CON/NUL 等继续允许，不套用 Windows 文件名规则；不同父级、大小写及兼容字符不擅自合并。目录锁定、b*/f*、版本、隐私、预览、备份和回滚不变，扩展保持 v0.5.1、流程规范 v0.1。
- **新增单测**：tests/vitest/folder-names.test.mjs 共 44 项，覆盖空白/不可见/控制字符、100 单元及超长边界、六种语言与 emoji/标点保留、同父 trim/NFC 重名、不同父与大小写/兼容字符区分、输入不变性。网页草案非法名称及重复草案编辑均保持任务版本/原方案和合成原生树不变，零目录创建。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:01，npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、11 个文件共 245 项 Vitest）；git diff --check 通过。仅使用合成树，未读取真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。本机忽略目录 artifacts/day08-check.log、artifacts/day08-unit.log 保留输出。
- **同步流程**：启动时间 09:00 PST，工作区干净，fetch 后 HEAD 与 origin/main 一致，今日无既有实质开发提交。显式暂存本轮四个文件，终端语义化提交、非交互真实 push 后独立核对远端 main、origin/main 与 HEAD，不把 dry-run 当成功。
- **遗留问题**：规范化检测仅 NFC，不做大小写折叠、兼容字符合并或真实目录整理；显式草案合并保护按 Day 9 实施，本轮不提前推进。

## 2026-12-15 — Day 7：空列表与无效输出安全降级

- **实质改动**：classify 收到空书签列表直接返回空 moves，不发模型请求。既有 build-library.ts 增加 assertAnalysisInput，API A/B、网页资料生成/接收与 A 共享接收器共用；持久化任务没有批次、含空批次、A 别名库存为空或批次没有可匹配别名时明确报错，避免空集合 every 判断误进 preview 或发送空模型请求。
- **失败行为与保护**：保持无效输出为失败/未完成批次，不补齐丢失身份、不生成全量兜底 moves；沿用既有错误可见性、退避和最多三次重试、有效重试恢复流程。错误阻断任务继续，后台既有 catch 仍负责记录任务错误。b*/f*、版本、目录锁定、隐私、预览、备份和回滚不变；扩展保持 v0.5.1，流程规范 v0.1。
- **新增单测**：tests/vitest/fail-safe.test.mjs 共 25 项，覆盖直接空分类、A 主题/分类空别名或无匹配映射、A/B 无批次/空批次的 API/网页阻断；空 HTTP body、空 content、非 JSON、空结果、缺行、缺评分均不生成部分 moves 或兜底结果。验证错误可见、退避期间零额外请求、三次失败后停止、有效重试恢复且零原生书签写入。
- **实际门禁**：本机 America/Los_Angeles 当日约 17:55，最后一轮 npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、10 个文件共 201 项 Vitest）；git diff --check 通过。只使用合成树和模拟网络/测试凭据，未读取真实书签或 Key、未调用付费模型、未下载或运行本地 Playwright。本机忽略目录 artifacts/day07-check.log、artifacts/day07-unit.log 保留最终输出。
- **调度与同步**：本次于 17:52 PST 才收到唤醒，晚于计划 09:00，不推断延迟原因。启动工作区干净、fetch 后 HEAD 与 origin/main 一致，今日无既有开发提交。显式暂存本轮文件、终端语义化提交、非交互真实 push 后另行核对 HEAD、origin/main 与远端 main，不把 dry-run 当成功。
- **遗留问题**：未评估真实分类准确率；草案目录名校验按 Day 8 实施，本轮不提前推进。

## 2026-12-14 — Day 6：受限 JSON 清理

- **实质改动**：在既有 build-library.ts 增加纯函数 normalizeJsonText，API 模型内容与网页粘贴解析共用；仅清理首尾空白/BOM，或移除一层完整的 json/无语言代码块（围栏独立成行，支持 LF/CRLF 和 JSON 大小写）。不执行代码、不补身份、不闭合截断 JSON，不接受单边围栏、其他语言标签、HTML 或围栏前后夹带内容。
- **边界与保护**：先检查原始长度再清理，网页原始 2,000,000 字符限制与 API 外层流式响应 1 MiB 字节限制保留，API 内容另受同级字符上限约束。后续仍 JSON.parse 并执行对象、recommendations/assignments 封装、任务版本和 b*/f* 身份验证；finish_reason=length 继续拒绝。目录锁定、阈值、隐私、预览、备份和回滚不变；扩展保持 v0.5.1、规范 v0.1。
- **新增单测**：tests/vitest/json-normalization.test.mjs 共 37 项，覆盖 BOM/空白、完整普通/JSON 代码块、多语/字符串中的反引号、单边/多块围栏、HTML/尾随内容/截断、无效类型、原始大小边界与传输截断。A/B 网页草案/映射包装正常接收；清理后 API envelope、旧版本、缺失身份和额外字段仍被拒绝，任务和合成书签树无部分写入。
- **实际门禁**：本机 America/Los_Angeles 当日约 19:25，npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、9 个文件共 176 项 Vitest）；git diff --check 通过。未读取真实书签或 Key，未调用付费模型，未下载/运行本地 Playwright。本机忽略目录 artifacts/day06-check.log、artifacts/day06-unit.log 保留输出。
- **调度与同步**：本次在 19:23 PST 才收到唤醒，晚于计划 09:00；仅记录观察，不推断延迟原因。启动工作区干净，fetch 后与 origin/main 一致，今日无既有开发提交。显式暂存本轮文件，终端语义化提交、非交互真实 push 后独立核对远端 main、origin/main 和本地 HEAD，不把 dry-run 当成功。
- **遗留问题**：JSON 清理不提高或证明模型分类准确率；空列表与无效输出安全降级按 Day 7 实施，本轮不提前推进。

## 2026-12-13 — Day 5：网页映射复用分类规则

- **实质改动**：src/organize.ts 的 A/B 网页分类资料复用 Day 4 的 CLASSIFICATION_RULES，保持主要用途、合法父类和跨领域不自动拒分语义一致；明确禁止创建/改名/删除目录、附加理由或额外字段。继续使用 taskId/version/batch/assignments，未混入 API recommendations 封装，未改接收器校验规则。
- **隐私与保护**：A 草案资料仍只含标题与域名，不套用分类 schema；映射资料保留 URL 脱敏和 strictPrivacy 查询参数清理。b*/f*、全局编号、任务/草案版本、批次和重放校验均保留，预览资料生成与结果接收不创建或移动书签。不改变目录锁定、阈值、备份下载门禁及回滚，扩展仍 v0.5.1，流程规范 v0.1。
- **新增单测**：tests/vitest/web.test.mjs 新增 17 项，覆盖 A/B 规则复用、映射精确 schema、普通/严格隐私、草案分级脱敏；API envelope、错任务、旧版本、跨批编号、前导零与额外字段均拒绝且保持任务/树不变；乱序批次沿用全局短编号，重放拒绝、全部批次完成后才预览。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:02–09:03，npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node）；npm run test:unit 返回 0（Chromium/Firefox 双构建、8 个文件共 139 项 Vitest）；git diff --check 通过。只使用合成书签树，未读取真实书签或 Key、未调用付费模型、未下载/运行本地 Playwright。本机忽略目录 artifacts/day05-check.log 与 artifacts/day05-unit.log 保留最终门禁输出。
- **环境排查**：首次写入使用的 python 命令指向 Windows 占位程序，未执行编辑；通过 git diff 和测试数量发现后改用 PowerShell 写入，核对源码/测试 diff，再重新运行两项完整门禁，以上结果均来自实际变更后的运行。
- **同步流程**：起始工作区干净、fetch 后本地与 origin/main 一致，今日无既有开发提交。显式暂存本轮四个文件，终端语义化提交、非交互真实 push 后另行核对 HEAD、origin/main 与远端 main，不将 dry-run 当推送成功。
- **遗留问题**：未测试真实模型分类准确率；JSON 容错继续按 Day 6 实施，本轮不推进下一日。
## 2026-12-12 — Day 4：统一 API 分类 Prompt 语义

- **实质改动**：src/ai.ts 提取 CLASSIFICATION_RULES 和共用 classificationPrompt；B（含 Quick 推荐）及 A 锁定草案后的分类请求复用同一语义与 recommendations JSON 封装。明确按主要用途分类、优先合适具体类但允许已给定合法父类、跨领域本身不构成拒分理由，信息不足或同样合适且无法确定主要用途时才标记模糊。评分仍是匹配强弱而非统计概率，不得为绕过门槛抬分。
- **安全边界**：保留 b*/f* 短编号、一条输入一次结果、标题/URL/描述仅为不可信数据、不创建/改名/删除目录、不执行或输出代码/HTML、不得返回真实浏览器 ID/路径/URL/理由及额外字段。未改变本地白名单、身份与版本校验、阈值、隐私、预览、备份和回滚；主题提炼/目录规划不套用分类输出协议，扩展仍 v0.5.1，流程规范 v0.1。
- **新增单测**：tests/vitest/api-prompts.test.mjs 共 16 项，模拟 A/B 请求检查语义、安全限制、短编号、数据/指令隔离和 recommendations 精确 schema；验证合法父类可被本地接收，以及网页 assignments 封装、额外顶层/行字段、非法目录、原生身份、重复及缺失身份均不产生部分计划或真实书签写入。所有网络响应为内存模拟，不调用真实模型或读取真实 Key/书签。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:05–09:06，npm run check 返回 0（TypeScript、Chromium 构建、全量 87 项 Node 测试）；npm run test:unit 返回 0（Chromium/Firefox 双构建、8 个文件共 122 项 Vitest 全通过）；git diff --check 通过。未下载或运行本地 Playwright；本机忽略目录 artifacts/day04-check.log 和 artifacts/day04-unit.log 保留命令输出。
- **同步流程**：启动工作区干净、fetch 后 HEAD 与 origin/main 一致，今日无既有实质开发提交。本轮通过终端语义化提交并执行非交互真实 push，执行后单独核对远端 main、origin/main 与本地 HEAD，不把 dry-run 或接口授权当推送成功。
- **遗留问题**：网页 Prompt 复用按 Day 5 实现，本次不推进；测试验证请求与协议保护，不证明真实模型分类准确率提升。

## 2026-12-11 — Day 3：分离 Popup 自动保存门槛

- **实质改动**：policy.ts 提取纯函数 decideAutoSave，Popup 和后台 QUICK_SAVE 共用自动保存目标判定；QuickJob.recommendation 增加可选 autoSaveBlockReason，区分 CLASSIFICATION_FALLBACK 与 SCORE_BELOW_AUTOSAVE，并在后台推荐及成功自动保存时记录。分类建议与自动保存诊断独立，不将自动保存评分拦截写成分类兜底原因。
- **行为与保护**：默认自动保存门槛仍 0.95；0.93 可通过 0.85 分类门槛，但直接保存仍按原行为转入待核对目录，0.95 等值可保存到建议目录。手动确认不应用自动门槛；后台按当前设置重新计算，不信任前端目标或旧诊断，保留候选目录白名单、隐私与页面身份校验。未改批量任务锁定、b*/f*、预览、备份和回滚；扩展保持 v0.5.1，流程规范 v0.1。
- **新增单测**：tests/vitest/autosave.test.mjs 新增 26 项纯函数测试（独立门槛、等值、原因优先级、无效输入、输入不变性）；tests/mvp.test.mjs 与 tests/popup-ui.test.mjs 共新增 6 项后台/DOM 回归，覆盖 0.93/0.95、手动确认、错误目标零创建、当前设置重算和诊断持久化。
- **实际门禁**：本机 America/Los_Angeles 当日约 09:01–09:02，npm run check 返回 0：TypeScript、Chromium 构建、全量 87 项 Node 测试通过；npm run test:unit 返回 0：Chromium/Firefox 双构建、7 个文件共 106 项 Vitest 全通过；git diff --check 通过。测试仅用合成树、模拟网络和测试凭据，未读取真实书签/Key、未调用付费模型、未下载或运行本地 Playwright。
- **调度与同步**：本次 08:58 PST 提前唤醒，先完成只读状态检查并等到 09:00 后开发，未因提前唤醒跳过当天任务。启动工作区干净，fetch 后本地与 origin/main 一致，今日无既有开发提交。本轮终端提交并执行非交互真实 push，随后独立核对 HEAD、origin/main 和远端 main，不将 dry-run 视为成功。
- **遗留问题**：新诊断暂不增加 UI 文案展示；真实分类准确率未评估。下一日从 Day 4 开始，不在同日重复推进。

## 2026-12-10 — Day 2：保留原始建议与兜底原因

- **实质改动**：PlannedMove 增加可选 recommendedFolderId、fallbackReason，schemaVersion 保持 1，旧任务无字段仍可读取。B 校验器保留决策诊断；A 的 API 分析和共享粘贴接收器通过 build-library.ts 的 libraryMoves 复用 Day 1 decideClassification，保留原始建议、最终位置及兜底原因。A 使用草案 f*，B 使用已验证的原生目录 ID，与各自 targetFolderId 的身份空间一致。organize.ts 现有接收流程直接传递 moves，无需重复改写。
- **行为与保护**：修复 A 直接选 Review 时 fallback 标记不一致；阈值和实际目标不变，模型模糊、低分、直接选 Review 的原因优先级不变。未改目录锁定、任务版本拒绝、预览、备份下载门禁和回滚引擎；扩展仍 v0.5.1，流程规范 v0.1。
- **新增单测**：tests/vitest/diagnostics.test.mjs 共 28 项，覆盖 A/B × API/网页的阈值等值、低分、模糊、原因优先级、直接选兜底及重启后诊断持久化；原始 assignment 保留、旧任务无字段兼容、草案编辑后旧版本结果拒绝且零部分写入。所有 API 响应使用内存模拟，不读取真实 Key 或书签，不调用付费模型。
- **实际门禁**：本机 America/Los_Angeles 当日约 16:21–16:22，npm run check 返回 0（TypeScript、Chromium 构建、全量 81 项 Node 测试通过）；npm run test:unit 返回 0（Chromium/Firefox 双构建、6 个文件共 80 项 Vitest 全通过）；git diff --check 通过。未下载或运行本地 Playwright。
- **调度与补跑**：本日 01:02 PST 提前触发时未开发，09:00 未确认再次触发；本次在用户提醒后补做 Day 2。通过现有本地任务管理接口将后续调度改为 17:00 UTC（当前 PST 的 09:00），并写入完整仓库流程与洛杉矶日期/时间检查，未创建重复任务或直接修改私有配置。配置保存不等于下一次真实运行验收；跨夏令时前仍需核对当地 09:00，本 15 天计划全部完成后停止推进。
- **提交与同步**：本轮使用终端提交并尝试非交互真实 push，最终 SHA 与远端一致性由执行后单独核对，不把 dry-run 当成功。
- **遗留问题**：诊断尚未在 UI 展示（按 Day 12）；未评估真实分类准确率。后续从 Day 3 开始，同日不重复推进。

## 2026-12-05 — Day 1：决策函数与首次规范归档

- **实质改动**：src/policy.ts 新增纯函数 decideClassification，保留推荐/最终目标、评分与三种确定性原因；模式 B 校验器接入。修复模型直接选择兜底却标为非兜底的标志；实际目标选择与现有 0.85/0.95 门槛不变。
- **新增单测**：tests/vitest/classification.test.mjs，30 项：等值/低分/模糊/直接兜底、0/1、NaN/Infinity/非法类型、输入不变性、B 白名单和缺项报告。
- **实际门禁**：本机 npm run check 成功，TypeScript + 81 项 Node；npm run test:unit 成功，5 个 Vitest 文件/52 项通过，Chromium 与 Firefox 构建成功。测试于本机本地时间约 20:27 完成。未下载或运行本地 Playwright，未调用真实模型或操作用户书签。
- **Git 初始化**：此前目录无 .git，本次取回 origin/main 历史并建立跟踪；恢复本地缺失的 MIT LICENSE，没有覆盖源码。仓库级改用 OpenSSL 后读取 GitHub 成功，没有关闭 TLS 证书校验。
- **同步方式与限制**：无交互终端推送探测遭 Windows 凭据存储/认证失败；此后执行环境从重连变为不可用，未能执行本地 git commit 或成功 git push。已通过用户授权的 GitHub 连接器提交本轮经过门禁的代码/测试和日志，保留父提交并核对远端，不冒称 CLI 推送成功。本日志与 Day 1 处于同一提交。
- **本地待对齐**：断开前 Windows 已写入源码、测试与初稿文档，dist 两套已构建。完成标记和最终日志在远端更新；连接恢复后先比较本地未提交副本和远端，不能盲目 pull、覆盖或重复执行 Day 1。
- **定时任务**：已在本机配置中找到启用的每日 09:00 本地任务，原提示词仅是“每天提交一次代码，上 github”。管理 API 多次读取/更新报错，最后连接关闭，未成功更改提示词，不能称无人值守闭环已验证。保持原时间，不创建重复任务，不手工改私有配置绕过接口。
- **遗留范围**：A 模式/任务存储诊断、Popup 自动保存区分、可见 UI 原因等仍按 Day 2 起执行；原因优先级固定为模型模糊、低分、模型直接选兜底。模型评分不是准确率，本轮没有证明准确率提升。
- **下一步**：恢复本地执行连接及任务管理能力后核对状态、更新现有定时提示词并验证幂等；不要提前做 Day 2 来补调度问题。

### Day 1 备注：恢复连接后的环境验收（2026-12-05，America/Los_Angeles）

- **远端与工作区**：`git fetch origin` 成功，确认 `origin/main` 为 `32bbd95a7f17fb12e35e72f8d6bd39d0368a16ad`。逐一比较六份本地文件：`src/policy.ts` 和 `tests/vitest/classification.test.mjs` 与远端一致；AGENTS、AUTOMATION_SETUP、DEVLOG、ROADMAP 是较早草稿，远端定稿已覆盖其有效规则并补齐完成记录。先将六份原文件及 SHA-256 比较记录备份到本机忽略的 `artifacts/day01-alignment-20261205-215233/`，再前移本地分支并只恢复这六份文件，未执行 hard reset 或 clean。对齐后 `git status` 为 `working tree clean`。
- **终端推送**：HTTPS origin 正确；凭据 helper 同时包含系统级 manager 与用户级 store。本次设置 `GIT_TERMINAL_PROMPT=0` 并运行 `git -c credential.interactive=false push --dry-run origin main`，仍报 `Unable to persist credentials with the 'wincredman' credential store`，不能认为终端推送已就绪。已提供在本人 Windows 终端运行的修复命令：`git credential-manager github login --username T-F07 --device`。不读取凭据文件，不记录 Token，不关闭 TLS 验证。
- **09:00 任务保存**：读取 AGENTS 与 AUTOMATION_SETUP，准备包含去重、单 Day 开发、Node/Vitest、双浏览器构建、日志及终端提交/推送的完整提示词。现有本地任务的管理接口 view/update/view 均返回 `Codex app tool request failed`；备用网页入口要求登录，未继续登录。回读本机任务配置确认仍为原简短提示词，更新时间未变，因此本次保存验收为**阻塞**。保持原每日 09:00 和启用状态，不新建重复任务，不直接改私有配置。
- **去重演练**：实际运行 `git log --since="00:00:00" --oneline`，核对 `32bbd95` 的 `Roadmap-Day: 01`、`Dev-Date: 2026-12-05`、实质源码/测试与路线图 Day 1 勾选一致；结果为 `SKIP_TODAY_ALREADY_COMPLETED`。Day 2 保持未勾选，扩展版本仍为 v0.5.1。演练证据保存到忽略的 `artifacts/day01-skip-verification.json`。
- **本次范围**：只补环境验收记录，不重做 Day 1、不开发 Day 2。源码和测试与已验证的 Day 1 提交一致，未重新运行构建/测试，沿用上方已明确标注时间的实际门禁记录；本文档提交不带每日开发 trailers，不计为第二个开发日。

### Day 1 备注：完成本人终端授权后的复核（2026-12-05）

- 用户在本人 Windows PowerShell 完成 GitHub 浏览器授权，实际推送 `32bbd95..3807e7e`，随后关闭交互再运行 dry-run 得到 `Everything up-to-date`。本轮命令核验本地 HEAD 和远端 main 均为 `3807e7e7e22bd1863be6a05bf9435bbab7707e28`，工作区干净，先前文档提交已上传。
- 本轮 Agent 受限环境的非交互 dry-run 返回码也是 0，但凭据 helper 仍输出 wincredman 持久化与 store 锁权限告警。本人终端的推送成功与 Agent 内的凭据存储告警分别记录；不据此保证未来每次无人值守都能成功。
- 再次读取原 09:00 任务、提交完整提示词更新并重新读取，管理接口仍均报 `Codex app tool request failed`。直接回读配置，提示词仍为“每天提交一点代码，到github”，更新时间未变，持久化验收仍未通过；GitHub 授权完成并未解决任务管理接口问题。完整待保存提示词已在本机 `artifacts/day01-scheduler-prompt.txt`，可在原任务编辑界面粘贴保存后重新打开核对，不创建重复任务。
- 路线图仍为 Day 1 已完成、Day 2 未开始。此次只有环境记录更新，没有源码、测试或每日开发 trailers 变化，不重跑 Day 1，不启动 Day 2。

## 既有基线（不计为本计划完成天数）

- 初始化前 v0.5.1：81 项 Node、22 项 Vitest、两套构建有通过记录；历史 CI 有 Chromium E2E 通过记录。
- 分类质量 RFC 是未来设计，未测得真实准确率，也未实现全部提案。
- v0.1 表示开发流程规范版本，扩展版本仍 v0.5.1。
