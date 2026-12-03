# Phase 2 开发与测试报告

## 交付

模式 A 的 API 分析、草案编辑、分类预览、双重备份门禁、原生创建与移动、创建/移动/删除断点核对及两阶段回滚已实现。工作台按七步流程显示。日常快存与原生星星仍只使用现有目录。网页 AI 方案粘贴 UI 未实现，按本轮范围预留共享接口。

核心 TS 文件保持 11 个：新增 build-library.ts，其余沿用原模块。ai.ts 负责网络；build-library.ts 不发网络请求。

共享接口：validateLibraryPlan、validateLibraryAssignments、acceptLibraryAssignments、editLibrary、startLibrary、libraryMutation、beginLibraryUndo。未来适配器可直接提交带 taskId/version 的结构化对象，复用校验、预览、备份和执行。不执行任何模型代码，不接受真实 Chrome ID 作为模型身份。

## 存储与恢复

OrganizeTask.library 保存 version、parentId、containerTitle、aliases（b* 到本机书签 ID）、plan（f*、父关系、名称、fallback）、locked、主题批次、assignments、preCreateIntent、createdMap、createdFolders、rollbackStage/orderCursor/cleanupCursor、deleteIntent 和 rollbackReport。

创建前持久化 creating 意图，含父 ID、名称、时间、原子节点序列和树指纹。创建后核对唯一新增空目录、时间、原父目录与完整创建前结构，再写映射。Chrome 不提供创建者令牌；若同名歧义或结构无法唯一核对则停止，不靠同名猜测。创建前中断且树完全未改变时，只能经用户明确确认“尚未创建”后重新尝试。

快照在任务开始时即持久化以固定分析基线；最终预览确认后下载原始 HTML，第六步再次检查快照、下载完成/存在和树指纹，成功才进入原生写入。任一失败不写书签。最近仅保留两次快照，容量不足停止，不申请 unlimitedStorage。

撤销先恢复实际移动的书签，再依据完整原子节点序列核对和恢复顺序，最后按实际父子关系计算深度，二级目录 → 一级目录 → 容器检查并删除任务创建的空目录。目录改名、移动、非空或无法确认归属时保留并报告。原有节点发生外部修改时停止。用户在任务新建目录中新增的内容可保留；原目录外部新增等冲突不会被覆盖。

目录草案最多两层（不含容器），8～12 为软建议。草案修改升版本、清空旧分类并强制重分析；编辑阶段没有可执行旧映射。模型乱序以 b*/f* 身份匹配，不按数组位置。主题阶段仅标题/域名，映射阶段发送标题/脱敏 URL。

## 文件清单

- src/types.ts、storage.ts：新增建库授权、阶段和持久化结构，兼容旧设置。
- src/build-library.ts：共享数据校验与结果接收、建库执行、恢复和回滚。
- src/ai.ts：主题提炼、目录草案与分批映射网络调度。
- src/background.ts：消息入口、授权与双重备份门禁，模式 A/B 分流。
- src/ui.ts、src/ui/options.html、src/ui/organizer.html：授权卡片、草案编辑、版本失效、预览和进度。
- package.json/package-lock.json、manifest.json：0.4.0、MIT 元数据和测试依赖/命令。
- tests/mvp.test.mjs、options-ui.test.mjs：模式 A 故障与交互测试。
- tests/vitest/library.test.mjs、vitest.config.mjs：5 个 Vitest 校验/创建中断/歧义/回滚测试。
- tests/e2e/extension.spec.mjs、playwright.config.mjs：真实 Chromium 隔离扩展工作流测试。
- .github/workflows/ci.yml、README.md：CI、双语安全免责声明与开发同步提示。

## 真实运行结果

| 验证 | 结果 |
| --- | --- |
| TypeScript + npm run build + 既有 Node 测试 | 78/78 通过；包括模式 A 的乱序校验、版本失效、创建写入后断点恢复、同名歧义、创建前中断人工重试、非空目录保留、自底向上删除及删除断点恢复 |
| 新增 Vitest（5 个测试） | 本地被 npm registry EIDLETIMEOUT 阻断；GitHub Actions 首轮已成功执行 Vitest。最新深度排序断言将由后续 CI 再验证 |
| Playwright（1 个真实扩展 E2E） | 未运行成功：同样缺少依赖，playwright 命令不存在；浏览器测试不得标为通过 |
| 依赖锁定 | 使用已缓存 registry 元数据离线生成 lockfile；生成锁文件不等于安装成功 |

尝试了默认缓存（EPERM），改为项目缓存后两次在线安装遭 registry TLS/空闲超时。遵循用户“闭环无法完成先上传”要求停止等待，提交脚本和失败状态。CI 后续运行结果必须看 GitHub Actions，不能从本报告推断 E2E 成功。

E2E 使用临时 profile，复制真实 dist 并仅对测试副本预授予假 AI 域名与下载权限；拦截网络，断言实际 Chrome 树和物理备份。生产 manifest 不改变。未访问真实用户 Key、书签数据库或 API。此测试不替代权限气泡、Chrome Sync 竞态或专业安全审计。

## 后续验收

依赖可用时运行 npm install --legacy-peer-deps、npm run check、npm run test:unit、npx playwright install chromium、npm run test:e2e。测试未通过前不要把开发上传视为稳定发行版。功能验收优先使用隔离的 Chrome 配置及少量合成书签。

仓库协作提示见 Issue #1。上传使用基于当前 main 的原子提交并检查预期分支 SHA，不强推、不覆盖并发贡献。保留已有 MIT 许可证。

CI 首轮：https://github.com/T-F07/ai-bookmark-organizer/actions/runs/47170465592 （ac09c66）。新增 Vitest 步骤成功，Chromium/E2E 仍待实际完成。随后补充全局按深度清理及 created 状态记录。
