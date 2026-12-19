# 架构与数据流（长期）

| 路径 | 责任 / 首读入口 |
| --- | --- |
| `src/server.mjs` → `src/application.mjs` | CLI、HTTP/WS 生命周期；应用组合、路由、身份校验、静态文件、SSE `/api/events` |
| `src/core.mjs`、`src/store.mjs`、`src/richtext.mjs` | 书/卷/章、搜索/替换/历史、软删除；文件持久化及迁移；内容格式和转换 |
| `src/auth.mjs`、`src/access.mjs`、`src/device-sessions.mjs`、`src/password-reset.mjs` | 书房账号/注册邀请与审批、设备会话及撤销、审批式重置；**书房角色与书籍角色分别判断** |
| `src/collab.mjs`、`public/src/editor.js`、`public/src/chapter-cache.mjs` | Yjs 文档与 WS，同步/重连、落盘、浏览器离线缓存与写入状态 |
| `src/backup.mjs`、`src/desktop-index.mjs` | 整库校验与恢复，定时快照；桌面可丢弃 SQLite 目录索引（不是稿件源） |
| `src/chapter-comments.mjs`、`src/chapter-revisions.mjs`、`src/chapter-shares.mjs`、`src/operation-log.mjs` | 审阅与分享、操作审计；公开只读试读页 `public/read-share.html` 独立于插件授权 |
| `src/plugin-host.mjs`、`src/manuscript-access.mjs`、`public/js/plugin-host.js` | 插件发现/兼容/生命周期、作用域、服务端书稿门面和前端贡献点 |
| `public/index.html`、`public/src/app.js`、`public/src/bookshelf.mjs`、`public/styles/app.css` | 共享 Web 工作台；`scripts/build.mjs` 由 esbuild 生成 `public/dist/`，不能只改生成包 |
| `desktop/main.cjs`、`desktop/cloud-api.cjs`、`desktop/cloud-gateway.cjs`、`electron-builder.yml` | Windows Electron 壳、隔离本机服务与云端 API 转发、预加载/原生能力及打包；历史 WebView2 预览不是主发布入口 |
| `mobile/www/`、`capacitor.config.json`、`android/` | 首次连接引导、安卓原生 URL 策略、WebView、可选更新配置及 Gradle 工程 |
| `plugins/`、`plugin-template/`、`tests/`、`scripts/` | 插件运行目录、模板、Node 测试、构建/验收/恢复工具 |

## 数据如何流动

1. 工作台用 HTTP JSON API 读取/写入 → 应用从真实会话解析身份并校验书级权限 → 业务模块 → Store 写索引、章节和历史。账号与会话在服务端管理，浏览器不能替宿主决定权限；管理角色不自动获得书稿正文阅读权。
2. 编辑器由 CodeMirror 6（文本/Markdown 路径）或 Tiptap/ProseMirror（富文本）提供界面。Yjs + `ws` 负责协作；`y-indexeddb` 在浏览器缓存状态。已打开页面断网时可继续写，重连同步；本地草稿不是已落盘回执。验证时区分编辑器内容、协作同步和重启后持久化。
3. 书库索引是 `data/library.json`；`chapters/`、`history/`、`collab/` 等分开存储；`auth.json`、`app-settings.json`、`plugin-data/` 等归各自服务。桌面 `catalog.sqlite` 的 `chapter_meta_v1` 是缓存，可在 `node:sqlite` 不可用时回退到书稿文件。没有独立 SQL 数据库服务，不要拿 SQLite 索引做备份。
4. 插件通过 `/api/ext/<id>/…` 与宿主交互，按用户/书/全局隔离数据。书稿授权由书主配置，宿主将**当前用户和实际插件**绑定到 `ctx.manuscripts`，每次读取重新判权。Node 插件和主站客户端脚本是可信代码，不是安全沙箱；只有独立插件视图有额外的 iframe 隔离。详见 [插件指南](../PLUGIN_GUIDE.md) 和 [书稿授权](../BOOK_PLUGIN_ACCESS.md)。
5. PC 云端模式加载随包界面，经本机网关转发 HTTP/SSE/WS，不将远程页面或插件脚本注入带原生能力的窗口。Android 引导保存书房地址后载入远程 Web 工作台；原生写入书房地址的桥只在随包引导页开放。详细见 [PC 直连](../PC端云端直连方案.md)。

依赖版本以 [package.json](../../package.json) 与锁文件为准。Web 构建用 Node/npm/esbuild；PC 用 Electron/electron-builder；Android 用 Capacitor 6、Gradle、JDK/Android SDK。生产反代和云主机属于部署设施，不是本地开发依赖。
