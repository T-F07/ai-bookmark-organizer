# 15 天原子化开发计划：模型建议 + 插件强制兜底

> 规范版本 v0.1；扩展现有版本继续使用 v0.5.1，不降级 manifest/package。  
> 基线提交：964255d。每个 Day 是一个 30–60 分钟工作包；阻塞时保留未勾选，下一次继续该包，不赶做下一天。  
> 原则：模型提出建议，插件确定性校验并决定是否采纳。模型不能授予目录权限或绕过备份、预览和回滚。

## 当前仓库盘点

| 范围 | 已有实现 | 规范化方向 |
| --- | --- | --- |
| 技术栈 | TypeScript 严格模式、原生 HTML/CSS、MV3，12 个核心 TS 文件 | 保持结构精简，无重型运行时依赖 |
| 书签读取 | bookmarks.ts：层级遍历、原生 ID/顺序、特殊节点保护、范围筛选 | 重复与失效身份的边界回归 |
| 模型调用 | ai.ts：OpenAI 兼容调用、JSON 输出、重试；API/网页两条分析渠道 | 统一语义协议与受限容错 |
| 映射与兜底 | policy.ts：b*/f*、白名单、低分/模糊兜底，默认 0.85/0.95 | 分离原始建议、最终位置与触发原因 |
| 整理模式 | B 锁定现有目录；A 草案确认、预览、新容器建库 | 共用决策，不重写执行引擎 |
| 安全闭环 | 最近两次快照、HTML 下载完成门禁、持久化意图、两阶段撤销 | 增量不绕过现有保护 |
| 构建 | npm run build → dist；build:firefox → dist-firefox；build:all 两套 | 两套均通过 |
| 单测与 CI | npm run check：TypeScript + Node；test:unit：双构建 + Vitest；Playwright 在 CI | 基线 81 项 Node / 22 项 Vitest，不等于实测语义准确率 |
| 本地 Git | 初始化前无 .git，先前通过 GitHub 接口同步；本次已接回 main 历史 | 凭据、机器连接和定时执行分别验证 |

## 共同完成门禁

1. 只实现第一个未完成 Day；必须有实质源码或测试增量，纯日志不算完成。
2. 起始工作区有非本轮改动时保留并报告，不自动 stash/reset/覆盖。
3. npm run check 和 npm run test:unit 全通过。后者已包含两套构建；本地不下载、不运行 Playwright。
4. 完成后勾选、更新 DEVLOG，显式暂存当日文件，语义化提交并核对远端 SHA。
5. 提交带 Roadmap-Day: XX、Dev-Date: YYYY-MM-DD。日期按执行环境本地日界线；迁移执行环境时先与调度日界线对齐。
6. checkbox、日志、实质开发提交三者一致且远端已确认才算完成。普通文档提交不计为每日开发。
7. 定时运行今日已完成则摘要后退出，不再推进；交互会话需用户明确授权才能提前继续下一天。
8. 构建/测试失败先修复。仍失败则 Day 不勾选，只提交经检查的 DEVLOG 阻塞说明，坏代码不能进入 main。
9. CLI 推送失败可使用已授权连接器安全回退，但必须如实说明传输方式、保留父提交并检查预期远端 SHA；不得把接口提交冒称 git push 成功。

## 每日工作包

- [x] Day 1: 提取可解释的确定性分类决策
  - 【目标模块】src/policy.ts、tests/vitest/classification.test.mjs（30–45 分钟）。
  - 【核心改动】纯函数区分推荐/最终目标及模糊、低分、直接选择兜底三种原因；B 校验器接入。修复直接选择兜底却标为非兜底，不改变实际保存目标或现有阈值。
  - 【单测要求】0.85 等值、低分、高分模糊、直接兜底、0/1、NaN/Infinity/非法类型、不变性、非法目录仍拦截。
  - 【预期 Commit 信息】feat(fallback): centralize classification decisions [Day 01]。

- [ ] Day 2: 在任务结果中保留建议与原因
  - 【目标模块】types.ts、build-library.ts、organize.ts 和 Vitest（45–60 分钟）。
  - 【核心改动】增加兼容旧任务的可选诊断字段；A 的 API/共享粘贴接收器使用 Day 1 决策，保留原始建议。
  - 【单测要求】老任务无字段仍可读；A/B 决策一致；旧版本结果不被接受。
  - 【预期 Commit 信息】feat(organizer): retain recommendation diagnostics [Day 02]。

- [ ] Day 3: 分离 Popup 自动保存门槛
  - 【目标模块】policy.ts、background.ts、ui.ts 小范围与对应测试（45–60 分钟）。
  - 【核心改动】提取自动保存判定，保留现有行为和 0.95 默认值，记录独立的自动保存拦截原因。
  - 【单测要求】0.93 分类可采纳但自动保存拦截；0.95 等值；手动确认不套用自动门槛；后台仍校验目标。
  - 【预期 Commit 信息】refactor(fallback): separate autosave decisions [Day 03]。

- [ ] Day 4: 统一 API 分类 Prompt 语义
  - 【目标模块】ai.ts 及请求协议测试（30–45 分钟）。
  - 【核心改动】A/B 共用主要用途、合法父类、跨领域不自动拒分等规则；保持 recommendations 封装。
  - 【单测要求】Mock 请求检查规则、短编号与安全限制，响应不得偷偷增加字段；不调用真实模型。
  - 【预期 Commit 信息】refactor(ai): share classification prompt rules [Day 04]。

- [ ] Day 5: 网页映射复用分类规则
  - 【目标模块】organize.ts、公共规则出口和 web Vitest（30–45 分钟）。
  - 【核心改动】复用 Day 4 语义，保留 taskId/version/batch/assignments；草案与映射仍分级脱敏。
  - 【单测要求】资料包含规则；API envelope、错任务/版本、跨批编号仍拒绝。
  - 【预期 Commit 信息】refactor(ai): align web classification protocol [Day 05]。

- [ ] Day 6: 受限 JSON 清理
  - 【目标模块】既有 ai.ts/organize.ts 解析器和纯函数测试（45–60 分钟）。
  - 【核心改动】统一 BOM、空白、完整代码块处理；保持大小限制。不使用 eval，不补缺失 ID，不自动闭合截断 JSON。
  - 【单测要求】合法对象可读；HTML、尾随内容、截断、超限拒绝；各路线保持 envelope 校验。
  - 【预期 Commit 信息】feat(parser): normalize bounded JSON wrappers [Day 06]。

- [ ] Day 7: 空列表与无效输出安全降级
  - 【目标模块】ai.ts/organize.ts 小范围守卫与测试（30–45 分钟）。
  - 【核心改动】空书签不请求模型；解析失败保持错误/未完成，不能伪造全部完成并兜底；保留受控重试。
  - 【单测要求】空列表零网络；缺项、非 JSON、空响应零写入，错误可见。
  - 【预期 Commit 信息】fix(ai): fail safely on empty or invalid results [Day 07]。

- [ ] Day 8: 草案目录名校验
  - 【目标模块】build-library.ts 的 folderTitle/plan 校验（30–45 分钟）。
  - 【核心改动】处理空白、控制字符、超长和仅不可见字符；只校验拟建草案，不能改名真实目录，不照搬 Windows 文件名限制。
  - 【单测要求】非法名称拒绝；多语、emoji、浏览器允许标点保留；同父规范化重名被发现。
  - 【预期 Commit 信息】fix(planner): validate draft folder names [Day 08]。

- [ ] Day 9: 显式草案合并的重映射保护
  - 【目标模块】build-library.ts、ui.ts 现有合并逻辑与测试（45–60 分钟）。
  - 【核心改动】把用户主动合并提取为可测操作，处理子目录引用/兜底约束，升版本清旧映射；不自动合并真实目录。
  - 【单测要求】同名不同父级、子目录迁移、兜底保护、循环/超深、版本失效。
  - 【预期 Commit 信息】refactor(planner): validate explicit draft merges [Day 09]。

- [ ] Day 10: 重复 URL 与身份回归
  - 【目标模块】bookmarks.ts/policy.ts 现有行为和测试（30–45 分钟）。
  - 【核心改动】明确同 URL 不同原生 ID 是不同书签，不自动去重/删除；补齐重复身份拒绝。
  - 【单测要求】同 URL 两条均映射；重复 b* 拒绝；功能参数不同不混合；重复原生 ID 坏树停止。
  - 【预期 Commit 信息】test(bookmarks): cover duplicate bookmark identities [Day 10]。

- [ ] Day 11: 失效书签与外部改动
  - 【目标模块】organize/build-library 既有 fingerprint 门禁与故障测试（30–60 分钟）。
  - 【核心改动】补强源消失、目标被删/托管、分析后外部移动的明确阻断，不猜目标或重建目录。
  - 【单测要求】冲突均零额外写入，原始基线保留，恢复不产生重复节点。
  - 【预期 Commit 信息】test(organizer): guard stale bookmark plans [Day 11]。

- [ ] Day 12: Dry-run 展示短原因
  - 【目标模块】ui.ts、organizer 页面、六语资源及 DOM 测试（45–60 分钟）。
  - 【核心改动】预览区区分建议/最终位置，展示短原因，兼容旧任务；不改变确认与备份顺序。
  - 【单测要求】旧任务兼容、六语完整、预览/切页零创建移动。
  - 【预期 Commit 信息】feat(ui): explain classification fallback in preview [Day 12]。

- [ ] Day 13: 两阶段撤销保护回归
  - 【目标模块】已有回滚引擎和 Vitest 故障测试（30–45 分钟）。
  - 【核心改动】补边界测试和必要小修，保持先归位/排序再从深到浅清理空目录，不新建第二套引擎。
  - 【单测要求】后加内容保留，目录改名/移动不误删，非空父保留，撤销断点可恢复。
  - 【预期 Commit 信息】test(rollback): protect concurrent user changes [Day 13]。

- [ ] Day 14: API/网页协议对照回归
  - 【目标模块】tests/vitest 与必要共用校验小修（30–60 分钟）。
  - 【核心改动】同组合成书签覆盖 API/网页 A/B，语义共用、封装隔离。
  - 【单测要求】乱序、缺项、非法 f*、提示词注入、错任务/版本；JSON 清理不削弱校验。
  - 【预期 Commit 信息】test(protocol): compare API and web safeguards [Day 14]。

- [ ] Day 15: 每日幂等门禁与归档
  - 【目标模块】已有 scripts、流程测试、DEVLOG/验收说明（45–60 分钟）。
  - 【核心改动】把稳定的每日状态规则固化为只读状态命令或脚本；不自动造业务代码、不伪造活跃度。
  - 【单测要求】临时 Git 仓库覆盖今日已完成、仅文档提交、记录不一致、脏目录、15 天全完成；重复运行不重复编码。
  - 【预期 Commit 信息】test(workflow): verify idempotent daily development [Day 15]。

## 边界与入口

不默认调用付费 API、读取真实书签/浏览器账户、批量抓正文、创建常驻脚本或制作商店发行版。准确率另用用户允许的脱敏标注集评估，测试通过不等于准确率已验证。

启动规则见 [AGENTS.md](../AGENTS.md)，进度见 [DEVLOG.md](DEVLOG.md)，调度条件见 [AUTOMATION_SETUP.md](AUTOMATION_SETUP.md)。15 天全完成后停止自动推进。

Day 1 的源码/单测已在本机通过门禁。随后本机连接不可用，使用已授权 GitHub 连接器提交；本地 CLI 提交/推送和定时任务配置尚需恢复连接后核对，详情见 DEVLOG。
