# AI Bookmark Organizer v0.5.1 / AI 书签智能整理 / AI 浏览器收藏夹整理

> 贡献前请先同步默认分支，并在 [协作提示 #1](https://github.com/T-F07/ai-bookmark-organizer/issues/1) 协调重叠修改，避免提交冲突。Please sync and coordinate before opening a PR. This notice does not lock the repository.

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
- 网页版 AI 路线同时支持模式 A / B：不填 API Key，分批复制脱敏指令或导出 TXT，粘贴 JSON 后严格校验并复用相同的预览、双重备份、执行与回滚引擎。网页版账号额度、收费和隐私政策由所选服务商决定。Web AI workflow without an API key: copy sanitized batches, paste structured JSON, validate, preview and safely apply through the shared engine.
- 六种界面语言：English、简体中文、繁體中文、日本語、한국어、Español。首次跟随浏览器，不支持的语言回退英文；可即时切换并记住选择。书签名称、URL 和用户输入不被翻译。Six UI languages, browser detection, English fallback and a persistent manual selector. User data remains unchanged.
- ai.ts 只负责模型请求；build-library.ts 与 organize.ts 的结构化结果校验及原生执行/回滚不依赖 API 路线。API requests are separated from the shared plan validation and native execution engine.
- 扩展内部支持卡片只提供 GitHub 项目主页。赞助与商务合作放在仓库文档，与书签数据隔离。The extension support card links only to the GitHub project; sponsorship information stays in repository documentation.

## 构建与使用 / Build & Use

~~~sh
npm install --legacy-peer-deps
npm run build          # Chromium -> dist/
npm run build:firefox  # Firefox -> dist-firefox/
# npm run build:all    # 两套产物 / both targets
~~~

同一份 `dist/` 可供 Chromium 桌面浏览器加载。Firefox 使用独立产物 `dist-firefox/`，两者共用同一套 TypeScript 业务逻辑。

| 浏览器 / Browser | 本地加载 / Local installation |
| --- | --- |
| Chrome | 打开 `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序 → 选择 `dist/` |
| Microsoft Edge | 打开 `edge://extensions` → 开发人员模式 → 加载解压缩的扩展 → 选择 `dist/` |
| Brave / Arc / Vivaldi | 打开扩展管理页（通常可输入 `chrome://extensions`）→ 开发者模式 → 加载 `dist/` |
| Firefox 127+ | `npm run build:firefox` 后打开 `about:debugging#/runtime/this-firefox` → 临时载入附加组件 → 选择 `dist-firefox/manifest.json` |

Chromium 构建最低内核版本为 123；缺少 `folderType` 时仍可扫描与按范围整理，但不按翻译后的名称猜测未知系统根的“散落”类型。Firefox 临时加载会在浏览器重启后移除；普通发行版的长期安装需要按 Mozilla 流程签名发布。

The same **dist/** targets Chrome, Edge, Brave, Arc and Vivaldi (Chromium 123+). Firefox 127+ uses **dist-firefox/** and temporary loading via `about:debugging`; persistent public installation requires signing. Build/unit checks do not replace real-browser acceptance tests.

在工作台选择 API 自动分析或网页版 AI 粘贴；只有 API 路线需要密钥。模式 A 需先在设置中授权“允许 AI 帮我建新文件夹”。详见 [v0.5.0 功能验收](docs/V0_5_RELEASE.md) 和 [多浏览器与支持规范记录](docs/BROWSERS_AND_SUPPORT.md)。

Firefox 等缺少书签导入生命周期事件的浏览器会关闭“原生星星自动分类”，避免批量导入触发大量 AI 请求；插件图标、右键、快捷键快存和模式 A/B 继续使用共享逻辑。设置页会显示能力提示。

升级时重新加载扩展并重开页面，无需卸载。快捷键建议 Alt+Shift+S（Mac Command+Shift+S）；旧绑定可能保留，请查看界面提示。遇到创建断点歧义，请核对实际目录，不要盲目重试。

## 测试 / Tests

~~~sh
npm run check
npm run test:unit
~~~

**v0.5.1 本地验证：81 项 Node 单元/集成测试、22 项 Vitest 测试通过，Chromium 与 Firefox 构建通过。** 按本次交付约束，本地不下载或运行 Playwright 浏览器；E2E 由现有 GitHub Actions 工作流处理，结果以 Actions 实际运行记录为准。本地单元测试通过不代表 E2E 或安全审计通过。

**Local status: 81 Node tests, 22 Vitest tests and both browser builds pass. Playwright is intentionally not downloaded or run locally; E2E remains in GitHub Actions.** Check actual CI results separately.

E2E 使用隔离临时 Chromium 配置、合成书签、假 Key 和网络路由拦截，不使用真实用户数据或付费 API。测试副本预先授予合成服务域名和下载权限以避免原生权限气泡，发布 manifest 仍保留按需权限。The E2E test-only manifest copy pregrants the mocked endpoint and downloads; production permissions are unchanged.

## 分类质量与后续迭代 / Classification Quality

分类分数是模型自评，不能直接理解成正确率。当前存在保守兜底与输入信息不足的质量问题，机制说明、推荐目录、分类 Prompt 和分阶段优化提案见 [分类质量复盘](docs/CLASSIFICATION_QUALITY_REVIEW.md)。该文档是后续设计，尚未修改业务代码或宣称准确率提升。

Classification scores are model-generated ratings, not calibrated accuracy. See the [quality review and improvement RFC](docs/CLASSIFICATION_QUALITY_REVIEW.md) for decision rules, a directory template, prompt examples and evaluation plans. Proposed changes are not implemented yet.

## 权限、开发记录与许可证 / Permissions, records & license

必需 bookmarks/storage/activeTab/scripting/contextMenus；downloads 和实际 HTTPS AI 域名按需申请。无 tabs/alarms/unlimitedStorage 权限。模型输出只当数据校验，不执行代码，不重新导入 HTML。

12 个核心 TS 文件（新增轻量 i18n 模块），不引入运行时国际化框架。源代码在 src，HTML/CSS 在 src/ui，六语字典在 src/locales.json，Chrome 标准消息在 src/_locales；Node/Vitest/Playwright 测试在 tests，记录在 docs。当前构建与赞助规范见 [多浏览器报告](docs/BROWSERS_AND_SUPPORT.md)，网页版与六语功能见 [v0.5.0 报告](docs/V0_5_RELEASE.md)，历史架构见 [Phase 2 报告](docs/PHASE2_REPORT.md)。历史文档中的旧版本功能与测试状态不代表本版。

MIT License © 2026 T-F07. 保留仓库既有许可证。This is a development build, not an audited or store-approved release.

## 🤝 合作伙伴 / Sponsors

以下为限量 3 席合作预留位，尚无已确认合作方。商业合作会明确披露，不影响分类结果或用户选择的 AI 服务。Three reserved slots; no confirmed sponsors. Partnerships will be clearly disclosed.

| 名称 / Name | 一句话简介 / Summary | 直达链接 / Link |
| --- | --- | --- |
| 待合作 · 01 | 模型与 API 服务合作 / Model & API services | — |
| 待合作 · 02 | AI 效率工具合作 / AI productivity tools | — |
| 待合作 · 03 | 开源生态支持 / Open-source ecosystem | — |

合作联系 / Contact: [salihen1111@gmail.com](mailto:salihen1111@gmail.com)。请注明服务名称、合作方式和公开披露信息；不接受读取、出售或关联用户书签的合作。

## ☕ 支持作者 / Support

本项目完全免费开源。如果它帮你省下了整理几百个书签的时间，欢迎请作者喝杯咖啡，支持项目持续维护：

- [Afdian · Support this project](https://ifdian.net/a/T-F07)
- 更多支持方式：筹备中 / More support options: planned.
