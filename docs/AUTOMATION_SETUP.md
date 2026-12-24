# 每日开发如何自动运行

## Day 15 只读状态门禁与归档

在 Git 工作树任意子目录运行 `npm --prefix <仓库根目录> run daily:status`，或在根目录运行 `npm run daily:status`。命令仅读取 Git、ROADMAP 和 DEVLOG，不修改文件、不编码、不暂存、不提交、不 fetch/push，也不操作调度器。内部日期按 America/Los_Angeles（包含夏令时）计算，未到 09:00 返回 BEFORE_START；今日已完成或全部完成优先返回停止状态。

- READY：可开始 `nextDay` 指定的第一个未完成工作包，仍须人工/Agent 遵守全部质量门禁。
- DONE_TODAY：今日已有实质源码/测试提交与每日字段、勾选、日期日志一致，停止推进。
- SYNC_REQUIRED：本地存在尚未进入缓存 origin/main 的提交，先核对真实远端并同步，不重复编码。
- BLOCKED：脏目录、缺失/分叉的远端缓存、勾选/日期日志/提交不一致、重复 Day、缺失每日字段或路线图异常，报告后先处理；退出码为 1。
- COMPLETE：15 个 Day 的勾选、实质提交与日志均一致，本地与缓存 origin/main 对齐，停止自动推进并通过任务管理接口停用/删除原任务，不制造后续提交。

脚本识别 src 下 TS/JS、scripts 下 mjs 和 tests 下 mjs/TS/JS 的实质文件改动；仅文档或环境验收提交不计完成。兼容已有提交中以空行分隔的 Roadmap-Day / Dev-Date 字段。历史提交审计只能确认记录和改动存在，不能代替实际测试成功证据；该证据仍由 DEVLOG 与门禁输出保留。

`synchronization.cachedOnly` 始终为 true：origin/main 是本地缓存，脚本绝不把缓存一致冒称真实推送成功。每次开发前需独立非交互 fetch，提交后需真实非交互 push，再用 `git ls-remote origin refs/heads/main` 核对远端 SHA 与 HEAD、origin/main。处于本轮尚未提交的合法改动中时 BLOCKED 是预期结果；全部提交并同步后再验收 COMPLETE。下方早期环境/授权说明是历史记录，不代表当前阻塞仍存在。

## 组成与当前事实

1. 调度器按时间唤醒 Agent；既有本地任务为每天 09:00，本次不擅自改时间或创建重复任务。
2. 执行环境要能读写仓库、运行 Node/npm/Git 并完成 GitHub 认证。本机任务需要电脑和应用连接可用；云端提醒不会自动获得本机磁盘。
3. AGENTS、ROADMAP、DEVLOG 和每日提交 trailers 保证一次只推进一个实质工作包，不为活跃度伪造提交。

本次 Day 1 源码和测试已通过本机门禁；后续机器连接不可用，因此用已有 GitHub 授权接口同步。终端认证失败、定时管理接口失败、本地最终记录未回写，均不算已经解决。不能仅因任务 ACTIVE 或代码已在 GitHub 就宣称每天无人值守已跑通。

## 已检查的基础条件

- 原目录没有 .git，现已接回 main 历史与跟踪关系；本地缺失 LICENSE 已恢复。
- 默认 Schannel 失败，仓库级 OpenSSL 可读取 GitHub；未关闭 TLS 验证。
- 连接器授权不等于终端 Git 凭据。不能将 Key/Token 写入文件、远端 URL 或日志。
- 管理接口未返回成功，不直接编辑私有 automation.toml。具体私有任务 ID/线程 ID 不写进公开仓库。

## 可复制到现有任务的完整提示词

```text
执行 T-F07/ai-bookmark-organizer 每日原子化开发。先定位仓库并进入 Git 根目录；本机通常为工作区下的 ai-bookmark-organizer。无法访问仓库或运行命令时报告阻塞，不伪报完成，也不创建新项目。

读取根目录 AGENTS.md，运行 git status --short --branch 和 git log --since="00:00:00" --oneline，读取 docs/ROADMAP_15D.md 与 docs/DEVLOG.md。

核对今日是否已有带 Roadmap-Day、Dev-Date trailers 的实质源码/测试提交，且 checkbox/日志一致。今日已完成则摘要后结束，不推进下一天。前次未推送合格提交先核对同步，不重复编码。普通文档提交不算每日开发完成。工作区有非本轮改动时保留并报告，不覆盖。

满足条件后无需二次确认，只实现 ROADMAP 第一个未勾选 Day 的一个 30–60 分钟工作包。遵守模型建议与插件强制兜底，保留锁定、b*/f*、版本、隐私、预览、备份和回滚。不读真实书签或 Key，不调用付费模型，本地不下载/运行 Playwright。

补单测并运行 npm run check 和 npm run test:unit。失败先修复；合理尝试仍失败则保持 Day 未完成，只提交 DEVLOG 阻塞说明，禁止坏源码进入 main。

通过后勾选当日 Day，在 DEVLOG 顶部写日期、功能、单测、实际门禁结果与遗留问题。显式 git add 当日文件，语义化 git commit，附 Roadmap-Day: XX 与 Dev-Date: YYYY-MM-DD，git push 后核对远端 SHA。只能用连接器时遵守 AGENTS 的回退规则，如实报告，不把接口同步冒称终端成功。结束汇报 Day、文件、测试、提交 SHA 和同步状态。15 天全完成后停止，不做空提交或重复推进。
```

## 实际验收条件

- 一次真实执行留下源码/单测 diff、门禁证据、DEVLOG、checkbox、远端提交。
- 同一天重跑应只汇报，不产生第二个开发提交。
- 离线、无额度、无认证或门禁失败时明确阻塞，不跳过门禁。
- 本机恢复后先比较本地未提交 Day 1 副本与已发布提交，安全对齐后再调度。
- 新云端 checkout 需拉取当前 main、配置依赖与授权，并对齐调度日界线；本机工作目录不会自动迁移。

恢复任务管理能力后优先更新现有任务，不创建重复任务。AGENTS 是执行规则，不是调度器；未来是否真的每日成功以实际运行记录为准。

## 连接恢复后的复核（2026-12-05）

- 本地已接回 Day 1 提交 `32bbd95`，对齐后的工作区干净；具体逐文件比较与备份见 DEVLOG 的 Day 1 备注。
- 终端非交互推送仍被 wincredman 凭据存储错误阻塞。需在本人 Windows 终端执行 `git credential-manager github login --username T-F07 --device`，完成后再验证 `git push --dry-run origin main` 和真实推送；不要将授权码或 Token 发到聊天或仓库。
- 已尝试用完整提示词更新原每日 09:00 本地任务，但管理接口报错，保存后回读仍为原简略提示词，**未通过持久化验收**。本机执行日界线为 America/Los_Angeles；不要混用 UTC 日期来跳过或重复每日任务。
- 手动恢复时将上方完整提示词粘贴到**已有任务**的编辑框，保留每日 09:00，保存后重新打开核对全文。首次实际执行仍需独立验收；仅启用任务不等于终端认证或无人值守开发已经跑通。

### 完成本人终端授权后的状态

用户已在 Windows 终端完成授权并真实推送 `3807e7e`，随后非交互 dry-run 成功，本轮也核对本地与远端 SHA 一致。Agent 的 dry-run 返回 0，但仍有凭据存储权限告警，未来真实定时执行需继续观察。09:00 原任务的读取、更新、回读接口仍失败；配置中的原简略提示词和更新时间未变，不能标为已保存。需在原任务编辑界面粘贴完整提示词、保存并重新打开核对；这是独立于 GitHub 登录的任务管理问题。
