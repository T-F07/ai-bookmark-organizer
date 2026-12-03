# AI Bookmark Organizer / AI 书签智能整理

> **作者正在上传 Phase 2 / Active development upload.** 贡献前请先同步默认分支，并在 [协作提示 #1](https://github.com/T-F07/ai-bookmark-organizer/issues/1) 协调重叠修改，避免提交冲突。Please sync and coordinate before opening a PR. This notice does not lock the repository.

## ⚠️ 安全说明与免责声明 / Security Notice & Disclaimer

1. **未进行专业安全与渗透测试 / No Security Audit or Penetration Testing**  
   本项目为个人开源效率工具，尚未经过专业第三方代码安全审计、渗透测试或恶意网络攻击模拟测试，仍可能存在未知逻辑缺陷、边缘 Bug 或安全隐患。自动测试不等于安全认证。普通缺陷欢迎通过 Issue/PR 反馈，请勿公开真实密钥或私密书签。  
   This project has not undergone a professional third-party security audit, penetration test, or hostile attack simulation. Unknown defects and vulnerabilities may remain. Automated tests are not a security certification. Do not publish keys or private bookmarks in issues.

2. **数据安全与备份责任 / Data Safety & Backup Responsibility**  
   尽管内置 Netscape HTML 物理备份、本地快照与两阶段回滚，Chrome Sync 或其他扩展的并发操作仍可能引发冲突。请在批量整理前确认本地备份已生成并妥善保存，不能保证所有异常都可自动恢复。  
   Verify and retain the downloaded backup before bulk changes. Chrome Sync and concurrent extensions may cause conflicts; recovery cannot be guaranteed in every situation.

3. **第三方 AI 服务与费用边界 / Third-Party AI Services & API Costs**  
   本工具采用 BYOK，由浏览器直接请求用户配置的第三方模型服务，不经过作者运营的中转服务器。作者不对第三方费用、接口稳定性、分类准确性和隐私政策承担责任。Key 默认仅会话保存；可选本机扩展存储不是系统密码保险箱。  
   Your browser directly contacts your chosen provider using your own key. The author does not control third-party billing, availability, classification accuracy or privacy policies. Optional local key storage is not an OS credential vault.

4. **按现状提供 / AS-IS Warranty**  
   本软件依 MIT 许可证按现状提供，不附带任何明示或暗示担保，包括适销性、特定用途适用性和无错误运行担保。作者或版权持有人的责任限制以 LICENSE 及适用法律为准。  
   Provided AS IS, without warranties, including merchantability, fitness for a particular purpose or error-free operation. Liability limitations are governed by LICENSE and applicable law.

## 功能 / Features

- Phase 1：图标、右键、快捷键快存；可选原生星星新建收藏自动归类；模式 B 锁定已有分类；现代卡片设置页。Quick save and locked existing-folder classification.
- Phase 2 模式 A：选择范围 → 目录草案 → 用户调整 → 批量分类 → 最终预览 → 双重备份 → 原生创建与移动。New categories stay in a named container, with at most two category levels.
- 模式 A 仅在工作台主动授权执行。日常快存、原生星星始终只使用已有目录。Daily saving never creates categories.
- 排除隐私目录及后代。主题分析仅标题和域名；分类使用标题及脱敏 URL，默认保留功能参数。Privacy exclusions and staged data minimization.
- 创建与删除均持久化意图；断点恢复核对结构，歧义停止。撤销先恢复实际移动的书签及完整顺序，再自底向上清理确认归属的空目录，保留用户新增内容并报告。Durable intents and conflict-aware two-stage rollback.
- 无常驻 content_scripts、轮询或后台保活。手动快存仅触发瞬间获取短元数据。No resident page scripts or keepalive loops.
- ai.ts 负责网络请求；build-library.ts 的校验、结构化结果接收、创建/回滚引擎独立。预留网页版 JSON 路线，不提供粘贴前端入口。Shared engine for a future structured-plan adapter.
- 合作信息仅读取本地 partners.json，与书签数据隔离，不自动切换服务。Local sponsorship display is isolated from bookmark data.

## 构建与使用 / Build & Use

~~~sh
npm install --legacy-peer-deps
npm run build
~~~

打开 chrome://extensions，启用开发者模式，加载 **dist/**。设置服务、Key 和发送同意。模式 A 需先在设置中选择“允许 AI 帮我建新文件夹”，再到工作台选择模式 A、范围与新容器位置。建库后可设置新的日常分类范围和待核对目录。

Load **dist/** as an unpacked extension. Configure a provider and key, consent to data transmission, and explicitly authorize mode A before starting it in the organizer.

升级时重新加载扩展并重开页面，无需卸载。快捷键建议 Alt+Shift+S（Mac Command+Shift+S）；旧绑定可能保留，请查看界面提示。遇到创建断点歧义，请核对实际目录，不要盲目重试。

## 测试 / Tests

~~~sh
npm run check
npm run test:unit
npx playwright install chromium
npm run test:e2e
~~~

**本地验证：78 项既有 Node 单元/集成测试通过。新增 Vitest 和 Playwright 测试脚本已配置，但依赖下载安装因 npm registry 超时失败，本地未完成运行，不能标为通过。** 详见 [Phase 2 报告](docs/PHASE2_REPORT.md)。GitHub Actions 首轮已通过新增 Vitest 步骤；Chromium/E2E 及后续修正以 Actions 实际结果为准。

**Local status: 78 existing Node tests pass. The new Vitest and Playwright suites are configured but NOT locally verified because dependency downloads timed out.** See the report and actual Actions results; do not interpret source upload as a verified production release.

E2E 使用隔离临时 Chromium 配置、合成书签、假 Key 和网络路由拦截，不使用真实用户数据或付费 API。测试副本预先授予合成服务域名和下载权限以避免原生权限气泡，发布 manifest 仍保留按需权限。The E2E test-only manifest copy pregrants the mocked endpoint and downloads; production permissions are unchanged.

## 权限、开发记录与许可证 / Permissions, records & license

必需 bookmarks/storage/activeTab/scripting/contextMenus；downloads 和实际 HTTPS AI 域名按需申请。无 tabs/alarms/unlimitedStorage 权限。模型输出只当数据校验，不执行代码，不重新导入 HTML。

11 个核心 TS 文件。源代码在 src，HTML/CSS 在 src/ui，Node/Vitest/Playwright 测试在 tests，记录在 docs。修改前请先看 [Phase 2 报告](docs/PHASE2_REPORT.md) 和 [协作提示](https://github.com/T-F07/ai-bookmark-organizer/issues/1)。历史文档中的旧版本功能状态不代表本版。

MIT License © 2026 T-F07. 保留仓库既有许可证。This is a development build, not an audited or store-approved release.
