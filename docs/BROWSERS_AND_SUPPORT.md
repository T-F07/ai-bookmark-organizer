# v0.5.1 多浏览器构建与赞助规范

## 构建与加载

| 命令 | 产物 | 用途 |
| --- | --- | --- |
| `npm run build` | `dist/` | Chrome、Edge、Brave、Arc、Vivaldi，Chromium 123+ |
| `npm run build:firefox` | `dist-firefox/` | Firefox 127+ 桌面版 |
| `npm run build:all` | 两个目录 | 一次生成两个浏览器产物 |

本机路径均位于 `D:\Desktop\03_ProgrammingProject\ai-bookmark-organizer`。Chromium 使用扩展管理页的开发者模式加载目录；Firefox 打开 `about:debugging#/runtime/this-firefox`，临时载入 `dist-firefox/manifest.json`。临时附加组件重启后需重新加载，长期公开安装需要 Mozilla 签名。没有运行本机 Playwright 或下载测试浏览器。

## 安全兼容行为

- `src/bookmarks.ts` 继续使用结构化层级遍历，根节点 ID 不要求数字。识别 Firefox `toolbar_____`、`unfiled_____`，菜单根也可参与全量/最近范围；菜单不被算成“书签栏/其他书签”的散落范围。
- 旧 Chromium 缺少 `folderType`、`syncing` 不会报错。未知根不依赖本地化标题猜测书签栏/其他书签身份，仍可使用全量、最近或限定文件夹范围。
- 受保护节点及其后代设为不可写：任意 `unmodifiable` 标记、托管节点、Trash/Speed Dial 特殊系统根、明确的厂商标志与分隔符。只有系统根才使用保守的特殊名称识别；普通子文件夹不因同名被排除。
- 节点不从原始树和快照中删除，因此备份、树指纹、原始顺序恢复仍完整。不可写节点不进入模型输入、分类目标或新容器目标。
- 新产物最低 Chromium 内核为 123，满足共享模块所用 JSON 导入语法；不再因 Chrome 134 才新增的书签字段阻止旧内核加载。特定浏览器仍需实际验收。

## Firefox 构建适配

Firefox manifest 由同一源 manifest 派生，源文件与 Chromium 产物不被改写：

```json
{
  "background": {
    "scripts": ["background/service-worker.js"],
    "type": "module",
    "persistent": false
  },
  "browser_specific_settings": {
    "gecko": {
      "id": "ai-bookmark-organizer@github.io",
      "strict_min_version": "127.0"
    }
  }
}
```

- Firefox 使用非持久模块事件页，不使用 Chromium Service Worker；文件名 `service-worker.js` 只是共享入口包装，并不宣称 Firefox 支持该后台类型。
- 构建为使用 API 的 JS 模块添加局部 `const chrome = globalThis.browser`，使用 Firefox 原生 Promise API，不修改全局对象，不复制业务实现或引入运行时 polyfill 库。
- Firefox 127 的可选域名写入 `optional_permissions`，避免依赖 Firefox 128 才支持的 `optional_host_permissions`；不会把所有域名变成安装即授权。
- 六语 JSON 字典在 Firefox 产物中转换为等价的本地 `locales-data.js` 模块，避免旧版 Firefox 不支持 JSON 导入属性导致所有页面无法打开。
- Firefox 的快捷键引导地址改为 `about:addons`；打开后通过附加组件管理页的齿轮菜单管理快捷键，不再复制 Chromium 专用地址。
- 本地存储缺少 `getBytesInUse` 时，使用完整序列化数据计算同一应用容量预算；原有快照保留上限和超额拒绝写入仍生效。`setAccessLevel` 也按能力检测。
- 缺少 `onImportBegan/onImportEnded` 时不注册原生星星自动归类监听，设置页禁用该开关并显示六语说明。插件图标、右键、快捷键快存及模式 A/B 继续复用原引擎。不会将批量导入误当成连续用户收藏。
- 自定义 API 地址如使用非标准端口，Firefox 的权限匹配方式与 Chromium 不同，需要单独核验；预设 HTTPS 服务不依赖自定义端口。

依然没有常驻网页脚本、网页注入监听、后台保活或新增必需权限。

## 赞助与联系

- 公开文案只按平台名称展示赞助渠道，不标注维护者所在地或国籍。
- `.github/FUNDING.yml` 仅配置作者提供的赞助链接：`https://ifdian.net/a/T-F07`。未替换成模板中的用户名或另一个域名。
- 其他赞助方式尚未开通：README 保留文字占位，FUNDING 注释保留将来配置位置，不放可点击的虚假 Ko-fi 账户。
- 联系邮箱统一为 `salihen1111@gmail.com`，README 使用 `mailto:` 链接。邮箱不注入扩展内部合作卡片。
- README 中下部只有 3 个明确“待合作”席位，不暗示任何已有商业伙伴；没有大图或二维码。支持作者区位于全文最后。
- 扩展内部 `partners.json` 仅保留 GitHub 仓库主页，`partnerConfig` 也只放行该精确地址，忽略商业列表、外部收款、联系和重定向 URL。设置页只渲染项目主页。
- 模型预设中的官方密钥获取链接仍用于用户主动配置 API，不属于合作赞助展示，也未替换为商业推广。
- 精简内部展示不等于已获得 Chrome Web Store、Edge Add-ons 或 Mozilla 审核批准；正式发布仍需各商店审查。

## 修改清单

- 扫描与存储兼容：`src/bookmarks.ts`、`types.ts`、`storage.ts`。
- 能力检测与页面提示：`src/native.ts`、`background.ts`、`ui.ts`、`ui/options.html`、`locales.json`。
- 内部支持入口：`src/policy.ts`、`partners.json`。
- 构建配置：`scripts/build.mjs`、`manifest.json`、`package.json`、`package-lock.json`、`.gitignore`。
- 仓库规范：`.github/FUNDING.yml`、`README.md`、本文件。
- 测试：新增 `tests/vitest/browsers.test.mjs`；调整 `tests/core.test.mjs`、`mvp.test.mjs`、`options-ui.test.mjs`。
- 原有 12 个核心 TypeScript 文件数量不变；两套产物不提交到源码仓库。

## 验证记录

- `npm run check`：TypeScript 与 81 项 Node 测试通过。
- `npm run test:unit`：4 个 Vitest 文件、22 项测试通过；包含特殊节点保护、字符串根 ID、Firefox manifest、产物入口与六语模块、存储容量降级、缺失导入事件和内部链接限制。
- `npm run build`、`npm run build:firefox`：两套完整产物生成成功。
- 上述为构建和单元测试结果，不代表已经在所有真实浏览器版本上完成端到端验收。保持先前要求，本地不下载或运行 Playwright。

## 官方技术参考

- [Mozilla background manifest](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background)：模块和非持久事件页。
- [Mozilla Chrome incompatibilities](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Chrome_incompatibilities)：API 命名空间及 Promise 差异。
- [Mozilla optional permissions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/optional_permissions)：Firefox 127 的可选域名写法。
- [Mozilla Firefox 138 release notes](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/138)：JSON 导入属性支持背景；扩展旧版本构建避免依赖该语法。
- [Vivaldi bookmark manager](https://help.vivaldi.com/desktop/bookmarks-speed-dial/bookmark-manager/)：回收站、快速拨号与用户文件夹的关系。
- [Chrome Web Store policies](https://developer.chrome.com/docs/webstore/program-policies)：提交仍需独立审核。
