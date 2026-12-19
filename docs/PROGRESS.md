# 翎 · 开发进度与续接点

> 更新时间：2026-12-17（凌晨，G3 收口）。续接顺序：先读本文件 → [docs/ROADMAP.md](ROADMAP.md) → `npm test` → 在隔离端口/数据上跑浏览器回归。若 token 不足，先更新本文件再暂停。

## 目标与边界

- 用户授权（`m01774`）：先把功能规划清单里 ★46 项已确定方向做出来，☆32 项作为后续更新计划，不要求本阶段实现；token 不足时保存进度等充值。
- **★46 项功能当前均已有落地实现与对应验证证据。** 项目已从 v0.1 单机写作工具重构为带账号、协作和现代编辑器的 v0.2 工作台；最后的 G3 已交付 Capacitor Android 工程与可安装调试 APK，构建、签名、静态契约、URL 策略及连接引导页已验证。**发布验收边界**：本机无可用的加速 Android 运行环境，未能完成真机/模拟器安装、WebView 连接服务器与手机断网合并实测；APK 使用 Android Debug 证书。Android WebView 复用经 C6 浏览器双端验证的同一套前端，但这不等于实体设备认证；正式发布还需真机回归、发布签名与商店打包。
- 用户自己通过 `start.bat` 启动的真实服务（默认 4317，项目根 `data/` 是真实数据）**不要杀、不要清、不要拿来做迁移测试**。本轮验证只在隔离端口 4399 与 `_tmp/e2e-data` 进行。

## 本轮交付摘要（已落盘、已构建）

- 新前端源码：`public/index.html`、`public/src/app.js`、`public/src/editor.js`、`public/styles/app.css`；沿用并增强 `public/js/plugin-host.js`；通过 `scripts/build.mjs` 打包到 `public/dist/app.js`（当前主程序约 337 KB）、`public/dist/editor-engines.js`（编辑器引擎约 2.1 MB）与 `public/dist/app.css`。旧 `public/js/main.js` 是 v0.1 实现，已不被新页面使用但保留在仓库。
- 新后端能力：`src/auth.mjs` 账号/会话/邀请；`src/access.mjs` 角色；`src/richtext.mjs` 格式转换；`src/collab.mjs` Yjs WebSocket 实时协作与落盘；`src/backup.mjs` 备份/恢复/整库导入导出；`src/core.mjs` 扩展至分卷/回收站/大纲/历史/搜索/替换/格式转换；`src/plugin-host.mjs` 增加 apiVersion、设置 schema、用户/书籍作用域存储；`src/application.mjs`、`src/store.mjs`、`src/server.mjs` 相应重写/扩展。
- 关键新增：**全文批量替换**（`POST /api/search/replace` + 搜索弹窗内“替换为…/全部替换”，修改前自动快照；富文本保留段落和格式；无编辑权限的章节跳过）；**历史版本行级对比**（历史列表“对比当前”，旧稿独有行红 −、当前新增/改动行绿 +）。
- 关键修复：真实浏览器调试发现并修掉 y-indexeddb 协作旧缓存覆盖新历史恢复版本的问题（历史恢复前清除该章 IndexedDB 缓存，并在 Provider 冲突时以服务器状态重建）；`exportState` 在房间未激活时从落盘 `.bin` 读取以免富文本格式丢失；偏好接口读 body 顺序错误导致 500；`/api/library` 错误路径；`applyCustomCss` 未定义变量；插件图标显示原始名称的问题；移动端顶栏溢出等。
- 文档：`README.md` 已按实际能力重写；[docs/ROADMAP.md](ROADMAP.md) 记录全部 ★46 与 ☆32；本文件为真实状态清单。

## Goal 续作增量（2026-12-16 · A2 独立故事看板）

- **A2 看板视图（已实现）**：`public/src/app.js` 在大纲面板新增「看板」入口；`openStoryBoard()` 复用同一个 `state.extra.outlineDraft`，以四列 `.board-column`（`idea` 灵感、`planned` 已规划、`writing` 写作中、`done` 已完成）渲染当前草稿的情节卡片，不开新数据模型、不额外改写书稿。卡片支持鼠标拖拽落列与底部「移到」下拉菜单两种改状态方式，每次修改立即调用既有大纲保存 API；保存后同步重绘看板，刷新后分组保留。卡片正文、标题、关联章节仍在大纲面板编辑；看板内「编辑」返回大纲并聚焦对应标题，「关联章节」在保存后跳转打开该章。新增卡片只添加到大纲草稿并返回大纲提示补全标题，由用户点击保存（服务端不接受空标题，避免自动保存报 400）。
- **权限与响应式**：无编辑权限（查看者/只读）不显示新增、编辑、拖拽和移动控件，只能查看当前保存的分组。`public/styles/app.css` 新增看板样式：桌面四列宽模态，≤860px 两列，≤560px 横向滑动单列；浅色、深色和暖纸主题复用设计变量，拖拽目标、键盘焦点和只读态有明确视觉区分。
- **验证（隔离环境）**：`node --check public/src/app.js`、`npm run build`、`npm test`（22/22）通过。临时 Playwright 脚本 `_tmp/e2e/board.mjs` 在全新 `_tmp/e2e-data` / 端口 4399 验收：四列标签与卡片初始位置；用「移到」把卡片从灵感改到写作中并由 API 轮询确认持久；用真实拖拽把已规划卡拖到已完成并由 API 轮询确认；`编辑` 回大纲且聚焦原卡片；从看板新建卡→返回大纲填标题与正文→手动保存→刷新保留 5 张卡；独立查看者账号只读看板无编辑控件；390×844 手机更窄视口看板不溢出、可横向滑到「已完成」列且移动按钮可点击。最终 `STORY BOARD E2E OK — no browser errors`。另以 `board-dark.mjs` 验证深色主题下卡片背景 `rgb(30,37,32)`、正文 `rgb(236,232,220)`，`DARK BOARD OK`。
- **交付素材**：`docs/screenshots/story-board.png`（桌面浅色初始）、`docs/screenshots/story-board-dark.png`（深色）、`docs/screenshots/story-board-mobile.png`（390px 手机）。README 已补充看板入口、拖拽/自动保存、只读与移动端说明。E2E 脚本与 `_tmp` 为开发期临时文件，不进仓库运行依赖。

## Goal 续作增量（2026-12-16 · E6 多套布局/主题方案与一键切换）

- **E6 多套布局与主题方案（已实现）**：`public/src/app.js` 在偏好「我的主题」中保存的每套方案都可单独套用；新增命令面板入口「切换界面方案：方案名」，输入方案名即可即时套用并保存到账号偏好，不必逐项调整。方案仍只属于当前账号，不写入书稿或插件数据。
- **数据保护修复**：新增 `restoreSavedLayoutPrefs()`，套用方案时一律保留当前 `savedLayouts` 列表与 `customCss`，修复此前「套用」会把草稿中自定义 CSS 清空的问题。通过命令面板套用前若需关闭正在使用的富文本编辑器，会先静默保存当前章节，避免未保存内容丢失。偏好弹窗草稿内套用与命令面板已落盘切换复用同一恢复逻辑。
- **隔离浏览器验收**：全新 `_tmp/e2e-data` / 端口 4399 上运行 `presets.mjs`。保存「深海夜读」「晨光手记」两套主题/布局方案；确认套用方案后自定义 CSS 保持；保存并刷新后，主题、强调色、字号、CSS 与两套方案均保持；在命令面板搜索并回车切换到「晨光手记」、刷新确认落盘，再切回「深海夜读」；回偏好删除一套并保存，刷新后仅剩保留方案且当前主题仍一致。结果 `E6 PRESETS E2E OK — no browser errors`。源码语法检查、`npm run build`、`npm test`（22/22）通过。
- **交付素材**：`docs/screenshots/layout-presets.png`（两套已保存方案）、`docs/screenshots/layout-quick-switch.png`（命令面板搜索方案）。

## Goal 续作增量（2026-12-16 · G2 Windows Electron 桌面版与 NSIS 安装包）

- **G2 Windows 桌面端（已交付，自动更新线上回环仍待发布环境验证）**：新增 `desktop/main.cjs`、`desktop/lib.cjs`、`electron-builder.yml`、应用图标 `build/icon.png` / `build/icon.ico` 和 `tests/desktop.test.mjs`。`package.json` 升级为 `0.2.0`、入口设为 `desktop/main.cjs`，开发依赖锁定 `electron@^38.8.0` 与 `electron-builder@^26.8.1`，生产依赖增加 `electron-updater@^6.8.11`（Electron 41/45 的安装约束与本机 Node 20 不兼容，实际验证通过的是 38.8.0）。新脚本：`npm run desktop`（开发启动）、`desktop:pack`（目录免安装版）、`desktop:dist`（NSIS 安装包）。
- **桌面壳**：启动时以 Electron 自带运行时（`ELECTRON_RUN_AS_NODE=1`）拉起内置 Node 服务，固定 `--host 127.0.0.1 --port 0 --data <目录>`，从子进程 stdout 被 `parseServerUrl` 严格校验为回环地址后再加载；退出时结束子进程。单实例锁、窗口状态记忆、打开外部链接交给系统默认浏览器、仅加载本机同源页面（`will-navigate` 拦截其他 URL）。`BrowserWindow` 采用 `nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`，不向页面注入 Node/Electron API。日志在 `userData/desktop.log`；会话/书稿/窗口状态都在 Electron userData 下，不碰浏览器版 `data/`。支持 `LING_DESKTOP_USERDATA` 指定整套用户配置目录、`LING_DESKTOP_DATA` 指定书稿数据目录，便于隔离测试或便携使用。
- **自动更新与离线**：`electron-updater` 仅在配置了 `LING_UPDATE_URL` 时启用，只允许安全 HTTPS（本机开发地址例外），启动后按延迟检查更新，并在日志记录跳过/失败；未配置时安静跳过，不阻塞启动。桌面版静态资源、服务、依赖均随安装包提供，运行时只访问回环地址，不依赖外网即可写作。**如实边界**：当前 `release/Ling-Setup-0.2.0-x64.exe` 未做代码签名；没有真实签名更新源、差分发布和从旧安装版本自动升级到新版本的回环实测，正式分发前需配置签名与发布文件。
- **打包关键修复**：`ELECTRON_RUN_AS_NODE` 不能执行 `asar` 内脚本，最初打包版因此报 `ENOTDIR`；`electron-builder.yml` 用 `asarUnpack` 解包 `src/**/*`、`public/**/*`、`plugins/**/*`，`getServerRuntimeRoot()` 在 packaged 时解析到 `resources/app.asar.unpacked`，打包版才可启动。最终同时产出 `release/win-unpacked/翎.exe` 与 `release/Ling-Setup-0.2.0-x64.exe`（101,015,140 字节）；`release/` 加入 `.gitignore`，可交付安装包留在磁盘但不塞入 Git 历史。
- **桌面自动测试**：`tests/desktop.test.mjs` 4 项（回环日志地址解析、服务参数与数据目录覆盖、窗口状态校验、更新地址安全约束），已接入 `npm test`。最新结果：**22/22 通过**（API 6、模板 1、node:test 统跑 15：桌面 4、番茄钟 8、内容块 2、安全 1）。
- **真实桌面包验收**：开发模式 Electron 冒烟通过（独立 userData/data，注册首账号、`/api/auth/me`、书稿 API、匿名访问被拒、外链拦截）。`desktop:pack` 生成后，打包版冒烟通过（`packaged: true`、`windows: 1`、`nodeIntegration:false`、`contextIsolation:true`、`sandbox:true`、desktop.log 字段正确）。NSIS 安装包经静默安装到 `_tmp/install-test` 后，实际运行安装出的 `翎.exe` 同样通过上述冒烟；Windows 文件版本信息为 `ProductName=翎`、`FileDescription=翎`、`ProductVersion=0.2.0.0`。测试安装/临时缓存均在 `_tmp/`，交付前清理；未对用户真实桌面安装或真实书稿数据做改动。截图：`docs/screenshots/desktop-windows.png`。
- **构建环境注意**：本机 DSH 沙箱里 Electron Builder 的用户目录缓存不可写、直连 GitHub 下载超时，且旧 `winCodeSign-2.6.0.7z` 含 macOS 符号链接解压需权限；本次通过工作区缓存的 Electron zip、npmmirror 二进制镜像、预置 `winCodeSign-2.6.0` 缓存并把 `TMP`/`TEMP` 指到工作区完成了打包与 NSIS。这是一次性环境排障，`npm run desktop:dist` 脚本本身未内置这些机器相关路径；普通使用直接运行已交付安装包，后续重新打包请在具备正常开发者模式/网络或已配置缓存的发布机执行。

## Goal 续作增量（2026-12-16 · D4 编辑器贡献点完整落地）

- **D4 编辑器贡献点（已实现）**：`public/js/plugin-host.js` 在原有 `ctx.ui.addEditorAction` 之外新增 `addEditorMenu`（选中文字的浮动格式条）、`addEditorCommand`（斜杠命令）与 `addEditorBlock`（富文本自定义内容块）；均按插件归属校验、支持 `docTypes`、`allowReadOnly`（工具栏/浮条）等声明，并在停用、重载或调用返回值时移除。`editor.js` 向插件动作传入受限编辑门面（`insertText` / `replaceSelection` / `runCommand` / `insertBlock`），宿主客户端通过 `getEditorSelectionActions()` / `getEditorSlashCommands()` / `getEditorBlocks()` 读取已注册贡献。
- **编辑器接入**：`public/src/editor.js` 把格式工具栏、选中浮条、斜杠菜单（含过滤/键盘/点击）、自定义块节点视图接为同一套贡献数据；Markdown 的插件 slash 命令落为文本；富文本的 `/quote-card` 等由 `addEditorBlock` 插入为持久化 atom 节点（属性 `pluginId/blockId/title/body`），提供默认卡片、定制 `render(root, { attrs, update, remove, ... })` 与只读回退。单个插件抛错只提示失败，不影响内置操作；只读成员只看到 `allowReadOnly` 的查看动作，查看动作通过门面读取选中文字。
- **不丢数据修复**：浏览验收发现自定义块在 Yjs 中属性完整，但服务端 canonical 序列化只输出空 div；已在 `src/richtext.mjs` 为 `pluginBlock` 补齐 HTML 属性（含 XSS 转义）、Markdown 可读引用块与纯文本标题/正文提取，保证 canonical、历史、导出、搜索及重新从章节播种都保留卡片正文。新增 `tests/richtext.test.mjs` 覆盖属性保留、多行正文与转义，已接入 `npm test`。
- **验证**：`npm test` 最新 **18/18 通过**（API 6、模板 1、番茄钟 8、内容块 2、安全 1；后三组由 node:test 一次运行共 11 项）；`npm run build` 成功。隔离端口 4399 / `_tmp/e2e-data`（全新数据）跑 `d4-ui.mjs`：Markdown 浮动菜单与插件 slash、富文本插件菜单/默认块/自定义块更新移除、刷新持久、查看者只读动作、停用插件后只读回退且 canonical 保留正文、重新启用后恢复渲染全部通过；结果 `D4 + EDITOR PLUGIN E2E OK — no page errors; only the intentional plugin failure was logged`。截图：`docs/screenshots/editor-plugin-slash.png`、`docs/screenshots/editor-plugin-selection.png`、`docs/screenshots/editor-plugin-custom-block.png`、`docs/screenshots/editor-plugin-readonly-fallback.png`。
- **文档**：`README.md` 与 `docs/PLUGIN_GUIDE.md` 增补四个编辑器贡献 API、参数、受限门面、自定义块模板/渲染与回退边界。

## Goal 续作增量（2026-12-16 · C1/F5 登录设备管理与会话安全）

- **C1 账号体系（已实现）**：在 `src/auth.mjs` 新增 `publicSession / listSessions / revokeSession / revokeOtherSessions`，`src/application.mjs` 新增 `GET /api/auth/sessions`、`DELETE /api/auth/sessions`（退出其他设备）与 `DELETE /api/auth/sessions/:id`（退出指定设备）。接口只返回随机生成的会话 ID、设备描述、时间和当前设备标记，不返回会话令牌或摘要；不能跨账号枚举/撤销别人的会话。
- **F5 基础安全（仍为部分）**：保持 scrypt 密码哈希、HttpOnly Cookie 与服务端令牌摘要；`/api/*` 响应统一 `Cache-Control: no-store`；登录限流返回 `Retry-After` 头；单设备撤销和退出其他设备后，原 Cookie 立即返回 401，当前浏览器会话保持在线。**仍未完成**登录限流的全面安全测试、会话过期策略的系统化回归、WS 越权测试与公网加固，因此不标“已实现”。
- **账号界面**：`public/src/app.js` / `public/styles/app.css` 的「头像 → 账号与偏好 → 登录与设备」显示设备名称、最近活动、登录时间与有效期；可退出单个其他设备或一键退出其他设备。新设备登录后打开账号面板即可看到。
- **顺带修复**：`public/src/app.js` 的注册流程原先在 `/api/auth/register` 已建立 Cookie 后再次调用 `/api/auth/login`，会在“登录与设备”里产生同一浏览器的重复会话；现在直接使用注册返回的用户和会话，不再二次登录。`npm run build` 已重建 `public/dist/`。
- **自动测试**：新增 `tests/security.test.mjs`（也已接入 `npm test` 与 `npm run test:security`），覆盖会话脱敏、跨账号不能撤销、单设备撤销、退出其他设备保留当前设备、密码哈希不泄露、注册响应 `no-store`、修改密码后其他设备失效等。`npm test` 最新 16/16 通过（API 6、模板 1、番茄钟 8、安全 1 个测试文件；其子测试全部通过）；`node --check` 通过。
- **浏览器验收**：隔离端口 4399 / `_tmp/e2e-data` 上 `security-ui.mjs` 从零注册后验证：2 个会话里撤销其他设备→旧 Cookie `/api/auth/me` 401、当前浏览器 200；3 个会话一键退出其他 2 个→两个旧 Cookie 均 401，当前设备保留并显示“共有 1 个有效登录”。结果 `SECURITY UI OK`，无 console/pageerror。截图：`docs/screenshots/account-sessions.png`、`docs/screenshots/account-sessions-after-revoke.png`。

## Goal 续作增量（2026-12-16 · B6 富文本只读保护）

- **B6 不丢数据（已实现）**：`public/src/app.js` 的用户偏好新增 `richEditorEnabled`（默认开启），可在「界面与快捷键 → 外观」关闭内置富文本编辑器。此时已有富文本章节打开为**只读保护**副本：显示白名单净化后的服务端原始排版，不启动 Tiptap/协作 Provider，不把 Markdown、纯文本或导出内容回写，原稿 `html`、`content`、`docType`、`rev` 均保持不变。顶部提供「导出排版 HTML」「导出纯文本」和「重新启用编辑器」；查看与导出不修改原稿。Markdown 章节仍可用内置 Markdown 编辑器写作。
- **顺手保护**：只读保护中禁用标题编辑和格式转换，状态栏标记「原稿未改动」，页面关闭前保存不会发写请求；关闭富文本前若当前富文本有未落盘修改会先保存确认。重新启用后重新加载原富文本，排版不丢。
- **净化边界**：`sanitizeRichHtml()` 基于 DOMParser 白名单重建安全片段，剔除脚本、事件处理器、危险 URL、iframe/object 等嵌入与不安全内联样式；HTML 导出复用净化结果。该函数从打包入口单独导出，便于后续安全回归；它不是完整 HTML 消毒库，若未来允许用户原始 HTML 透传，应另行升级。
- **验证**：`npm test` 15/15 通过（API 6、模板 1、番茄钟 8）；`npm run build` 成功。全新隔离数据（端口 4399）浏览器脚本 `b6.mjs` 通过：取消勾选后只读保护生效、键入/API 写入均被阻止且原稿哈希/rev 不变、HTML 与 TXT 下载内容正确、XSS 样本净化、关闭期间 Markdown 正常编辑、重新启用后加粗/段落完好、刷新后保护偏好仍在。截图：`docs/screenshots/rich-editor-toggle.png`、`docs/screenshots/rich-readonly-protected.png`、`docs/screenshots/rich-editing-restored.png`。

## Goal 续作增量（2026-12-16 晚 · 插件贡献点）

- **D4 编辑器贡献点（部分）**：`public/js/plugin-host.js` 新增 `ctx.ui.addEditorAction({ id, label, title?, docTypes?, allowReadOnly?, run })`，`public/src/app.js` 的编辑器工具栏渲染并执行插件动作；Markdown 与富文本两种章节都可用，只读成员默认禁用、声明 `allowReadOnly: true` 的查看类出口可用。浮动菜单、斜杠命令与自定义内容块尚未实现，因此 D4 只从“未实现”提升为“部分”。
- **D7 插件设置页**：新增 `ctx.ui.addSettingsPage({ id, title?, render(root, info) })` 完整自定义设置页贡献点，保留旧式 `renderSettings` 回退，`openPluginSettings` 的优先级为自定义页 → 旧式函数 → 声明式 schema 表单；`ctx.app.openSettings()/getPreferences()` 可作为设置入口和偏好读取。
- **D10 官方示例**：灵感收集箱从 `plugin-template/` 升级为第 4 个内置官方插件 `plugins/inspiration-inbox/`（模板同步）：工具栏“收灵感”动作、声明式 `settings`（`maxItems`，用户作用域，默认 200、范围 10–500）；服务端读取 `ctx.settings.get('maxItems', 200)` 并在 POST `/items` 达到上限时返回 `INBOX_FULL`。每日目标升级至 v1.1.0，添加只读成员也可用的“今日目标”编辑器动作。富文本编辑器示例插件仍未完成，D10 仍为“部分”。
- **测试**：新增隔离浏览器验收：两个官方动作在 Markdown→富文本转换后都保留；点击动作能打开并高亮对应面板；四个内置插件显示、`灵感收集箱 · 设置` 自动表单默认 200，保存 10 后第 11 条被 400 `INBOX_FULL` 拒绝，改回 15 后第 11 条成功；临时探针验证 `addSettingsPage` 完整自定义页和旧式 `renderSettings` 回退（验证后已删除探针）。`npm test` 仍 15/15 通过。
- **文档**：`README.md` 与本文件更新插件数量、机制与状态；`docs/PLUGIN_GUIDE.md` 增补 manifest `settings`、`addEditorAction`、`addSettingsPage`、`ctx.app` 两个新方法和服务端 `ctx.settings` 契约。新增截图 `docs/screenshots/plugin-editor-actions.png`、`docs/screenshots/plugin-inbox-settings.png`。

## Goal 续作增量（2026-12-16 深夜 · B4 编辑器便捷编辑）

- **B4 便捷编辑（已实现）**：`public/src/editor.js` 为 Markdown 与富文本两种运行时都加了**选中文字的浮动格式条**（Markdown：加粗/斜体/删除线/行内代码；富文本另含下划线/高亮），以及行首 `/` 唤出的**斜杠块菜单**：支持按名称/关键字过滤、↑↓ 选择、Enter/Tab 确认、Esc 关闭、点击条目；Markdown 提供标题 1–3、无序/有序列表、引用、代码块、分隔线，富文本另含正文段落、高亮、3×3 表格。菜单会先删掉斜杠查询文本再插入块，只读模式不显示编辑浮层。
- **快捷键与撤销重做**：Markdown 新增 `Ctrl/⌘+B` 加粗、`Ctrl/⌘+I` 斜体、`Ctrl/⌘+E` 行内代码、`Ctrl/⌘+Shift+X` 删除线、`Ctrl/⌘+Alt+1/2/3` 标题；富文本沿用内置 `Ctrl+U` 等下划线/加粗快捷键并新增 `Ctrl/⌘+Shift+H` 高亮。两种编辑器都用工具栏和键盘验证了撤销/重做，且本地 Yjs 更新、退出编辑重入/API 读取后内容与 HTML 标记（`strong`/`u`/`mark`/`h1`/`table`）保留。斜杠命令与浮动格式条是核心内置能力，尚未开放为插件贡献点，因此 D4 仍为“部分”。
- **修复/收口**：浮层挂在 `body` 并随 runtime `destroy()` 移除所有监听，不随章节切换泄漏；重建 `public/dist`；`npm test` 15/15 通过（6+1+8）。全新隔离数据上浏览器脚本 `editor-assist.mjs` 通过：Markdown 浮动加粗、撤销、重做、`Ctrl+B`、斜杠菜单过滤/键盘导航/代码块插入；富文本浮动加粗、撤销、重做、`Ctrl+U` 下划线、`Ctrl+Shift+H` 高亮、斜杠正文→标题→表格并落盘，`EDITOR ASSIST E2E OK — no browser errors`。新增截图 `docs/screenshots/floating-format-toolbar.png`、`docs/screenshots/slash-command-menu.png`。

## Goal 续作增量（2026-12-16 深夜 · E7/E8 插件主题与沙箱工作视图）

- **E7 插件注册主题（已实现）**：`public/js/plugin-host.js` 新增 `ctx.ui.addTheme({ id, name, description?, mode?, tokens })`；校验 id/name/mode/tokens 字符白名单并拒绝 `url(...)`、分号/大括号/尖括号等注入值；未知 token 被忽略。`public/src/app.js` 将完整主题 token 映射为根 CSS 变量，外观偏好中与内置主题一起选择、保存到用户偏好 `pluginTheme`；顶栏主题切换也包含插件主题。保存时记住进入插件前的内置 `themeFallback`；插件停用/卸载/重载失败或客户端异常时，`syncPluginContributions()` 清除失效主题并自动回退到该内置主题并落盘，丢弃失效的独立视图。
- **E8 独立工作视图（已实现）**：`ctx.ui.addView({ id, title, description?, icon?, html? | src? })` 注册只读性质的独立 HTML 工作台；`html` 使用 `srcdoc`，`src` 仅允许本站本插件 `/plugin-assets/<id>/...`。侧栏出现「插件工作台」导航，点击后保存当前章节并切换主工作区，返回按钮恢复写作。iframe `sandbox="allow-scripts allow-forms allow-downloads allow-modals allow-popups"` 不含 `allow-same-origin`，隔离父页面 DOM、Cookie、LocalStorage 与带凭证的同源请求。宿主仅接受当前 iframe `event.source` 的白名单消息：iframe→宿主 `ling:ready`、`ling:notify`（≤300 字）、`ling:open-chapter`（经正常权限校验）、`ling:open-settings`、`ling:close`、`ling:resize`（180–3000）；宿主→iframe `ling:init` / `ling:theme` 只提供只读主题与语言。`pluginAppFacade` 增 `reloadPlugins()`；`getState()` 增 `pluginTheme`、`activePluginView`、`sidebarOpen` 等字段。
- **文档**：`docs/PLUGIN_GUIDE.md` 新增 `addTheme`、`addView`、token 列表、消息协议、沙箱信任边界与最新 `ctx.app`/`getState()` 说明；README 插件节同步。临时诊断探针 `plugins/zz-e78-fixture` 仅用于验证，已在收尾时删除，不随产品交付。
- **验证**：`node --check` 与 `npm run build` 成功；`npm test` 15/15 通过（6 API + 1 模板 + 8 番茄钟）。全新隔离数据（端口 4399）Edge headless 专项 `e78.mjs` 全通过：插件主题保存（`accent=#c7834c`、`bg=#191411`、`theme=dark`）并刷新持久；带注入内容的不安全主题被拒绝；`srcDoc` 视图收到 init 后显示 `已连接 · zz-e78-fixture · dark · #c7834c`；iframe 内访问 `parent.document` 为 blocked；宿主仅接收当前 iframe 的通知，页面伪造 `window.postMessage` 被忽略；返回写作恢复编辑器；通过 API 停用提供插件并 `reloadPlugins()` 后清除 `pluginTheme`、恢复内置 light、导航与视图移除。截图检查：主题选择器正常高亮“琥珀夜读 · 深色”；深色主工作区 + 独立工作视图边界清晰；验证中 `bg2` 初始映射继承内置值的问题未影响明暗/文字/强调色，可后续补齐。

## Goal 续作增量（2026-12-16 晚 · F5/F6 实时安全与权限隔离收口）

- **F5 基础安全（已实现，限项目自身边界）**：登录失败按来源限流并返回 `Retry-After`；会话令牌只存摘要、Cookie 为 HttpOnly/SameSite，过期或被撤销即拒绝；`/api/*` 统一 `no-store`，写请求校验同源 Origin。协作 WebSocket 在升级握手阶段校验会话、Origin 与章节权限，viewer 的 Yjs 更新不会写回，异常连接在权限变化后立即断开。`tests/security.test.mjs` 覆盖会话脱敏、跨账号隔离、过期、限流；`tests/collab-security.test.mjs` 4 项覆盖 WS 升级鉴权/成员隔离/viewer 只读不落盘、降级立即只读、移除或退出断开 `4403`、撤销其他设备/改密/退出使 WS 与 SSE 立即断开、恢复权限后可再编辑、停用账号立即断开并拒绝旧 Cookie 重连。真实浏览器 `security-ui.mjs` 验证账号面板退出其他设备；`live-access.mjs` 验证协作者在线时降级只读、移除成员后无法保存/加载、撤销会话后转回登录页，`LIVE ACCESS E2E OK — no page errors`。说明：这是基础应用安全加固，不等同于公网部署的安全审计；面向公网仍需 TLS 反向代理、防火墙、强口令策略与运维监控。
- **F6 书稿权限隔离（已实现，宿主接口边界）**：`src/plugin-host.mjs` 对所有带 `bookId` 的插件请求先校验调用者的书籍成员资格（至少 viewer）；`ctx.bookStorage` 的读取要求 viewer、`set`/`update` 要求 editor 或 owner，移除成员或降级后立即拒绝；带书籍作用域的插件设置写入同样按角色校验，`ctx.storage` 维持按用户隔离；内置灵感收集箱的书稿读写因此不能绕过书籍权限。`tests/plugin-isolation.test.mjs` 覆盖 owner/editor/viewer/outsider、移除成员后 403、不存在书 403、用户私有存储互不可见、内置灵感箱读写 403/成员隔离与书籍设置越权写入 403。`ctx.core` 仍通过 actor 走核心权限；既有成员/邀请/回收站/历史等 API 隔离测试保持通过。说明：插件服务端模块是按管理员授权安装的可信 Node 代码，本项保证的是宿主提供的书稿/同步/插件接口不能绕过权限，不等同于操作系统级恶意代码沙箱；独立插件工作视图的浏览器沙箱见 E8。
- **回归结果**：`npm test` **27/27 通过** —— API 6、模板 1、`node:test` 统跑 20（桌面 4、番茄钟 8、内容块 2、安全 1、实时协作安全 4、插件隔离 1）；`npm run build` 成功。安全/权限测试均在隔离数据上运行，未接触真实书稿。

## Goal 续作增量（2026-12-16 晚 · B1/B3/B6 三格式可替换编辑器）

- **B1 可替换编辑器模块（已实现）**：章节支持纯文本、Markdown、富文本三种 `docType`；`plugins/editor-plaintext`、`plugins/editor-markdown`、`plugins/editor-richtext` 三个内置插件各自在清单声明 `editor: { type, label, description }`，客户端通过 `ctx.ui.addEditor({ id, docType, label, description, create })` 注册完整编辑器运行时。`public/js/plugin-host.js` 增加 `slots.editors / getEditors()`；`scripts/build.mjs` 将 Tiptap、CodeMirror 与编辑器运行时拆入 `public/dist/editor-engines.js`（约 2.1 MB），主程序 `public/dist/app.js` 约 278 KB；三个插件动态加载同一引擎包，可按插件清单顺序替换同格式提供者。`src/plugin-host.mjs` 校验并公开 `editor` 能力，插件数量由 4 增至 7，`tests/editor-plugins.test.mjs` 验证清单与独立启停。
- **B3 富文本增强（已实现）**：在原有标题、字体、文字颜色、高亮、下划线、删除线、引用、列表、链接、图片、代码块、表格等 Tiptap 扩展和工具栏之上，新增 `FontSize` 扩展与「字号」工具：对选中文字写入 `textStyle.fontSize`，整数范围 12–48 px，空值恢复继承，非法输入拒绝并提示；`tests/richtext.test.mjs` 验证字号、字体、颜色写入 canonical HTML，隔离浏览器实际验证选中两段文字后输入 24 生效（段落变 24px），输入 99 被拒绝。其余颜色/字体/表格/图片控件仍在工具栏中可见并沿用既有扩展（本轮未对图片上传做新的端到端验证）。
- **三格式保真（B5/B6 收口）**：纯文本为逐行字面内容，不解析 Markdown 标题/加粗/列表，也不解析 HTML 标签；纯文本→富文本只生成普通段落，Markdown→富文本才解析标记；Markdown→纯文本去除标题、强调、列表、引用、链接、行内代码等标记并还原反斜杠转义；富文本→纯文本保留文本与属性内容。`src/richtext.mjs` 增加转义保护/还原与 `markdownToPlainText`，`src/core.mjs` 的 Markdown→纯文本转换改用该函数；`src/store.mjs` 校验三值、`src/backup.mjs` 保留三值。新增测试覆盖纯文本→富文本不解析、Markdown→纯文本与反斜杠字面量、三格式 API、插件停用/恢复、编辑器贡献点。隔离浏览器验证了纯文本→富文本→Markdown→纯文本往返后原文逐字一致，`<script>` 与 `**不是粗体**` 等字样按字面保留，控制台无错误。
- **插件停用/缺失/旧偏好只读保护（B6）**：`public/src/app.js` 为每种格式选择第一个已启用提供者；若对应编辑器插件未启用或缺失，章节只读展示服务端保存的原稿，可导出纯文本（富文本另可导出排版 HTML），禁用标题编辑和格式转换，不启动该章编辑/协作 Provider，不把只读回退内容写回；重新启用插件后强制重载并恢复编辑。旧偏好 `richEditorEnabled=false` 仍作为富文本额外保护。隔离浏览器分别停用纯文本、Markdown、富文本插件，验证只读显示字面原文、整页刷新仍只读、API 读取的 canonical 内容不变、重新启用恢复原文与编辑。
- **验证记录**：`node --check public/src/app.js public/src/editor.js public/js/plugin-host.js scripts/build.mjs`、`npm run build` 成功；`npm test` **32 通过 / 0 失败**（API 6、模板 1、node:test 25：桌面 4、番茄钟 8、内容块 2、安全 1、实时协作安全 4、插件隔离 1、富文本 3、编辑器插件与三格式 2；旧 richtext 测试新增字号断言）。隔离数据端口 4399 Edge headless 专项：`editor-plugin-e2e.mjs` 验证 7 插件、三种引擎、字号校验与生效、各编辑器插件停用/恢复、富文本插件停用、旧偏好保护、core canonical 不变、协作配置/下载；`editor-plugin-extra.mjs` 验证纯文本/Markdown 插件停用后的整页刷新只读与恢复、三种转换往返逐字一致；最终均为 ALL ... CHECKS PASSED，无页面错误。脚本为开发期临时文件，未作为 npm test 依赖。
- **截图**：已更新 `docs/screenshots/editor.png`（Markdown）、`rich-editor.png`（富文本含字号工具）、`rich-readonly-protected.png`、`rich-editing-restored.png`；新增 `rich-font-size.png`、`plugin-manager-editor-engines.png`、`editor-plaintext.png`、`editor-plain-plugin-disabled.png`、`editor-markdown-plugin-disabled.png`、`rich-from-plain-literal.png`。README 与插件指南同步三格式、addEditor 接口与测试数量；进度标注图仍是上一轮的 29/17 版本，未重绘。

## Goal 续作增量（2026-12-16 深夜 · D3 插件界面贡献点收口；D5 插件菜单/快捷键）

- **D3 界面贡献点（已实现）**：`public/js/plugin-host.js` 新增 `slots.sidebarItems / inspectors / menus` 与 `ctx.ui.addSidebarItem({ id, label, title?, icon?, order?, onClick({event,app,plugin}) })`、`ctx.ui.addInspectorPanel({ id, title, description?, icon?, order?, mount(root,{app,plugin,close}) })`、`ctx.ui.addMenuItem({ id, label, description?, group?, icon?, order?, onClick({event,app,plugin}) })`，并新增 `getSidebarItems/getInspectorPanels/getMenuItems`（按 `order` 升序）。配合已有顶栏按钮、状态栏组件、工具面板、设置页、主题、工作视图和编辑器贡献，清单 D3 的顶栏/状态栏/侧栏/右侧面板/设置页各项均已有接口与界面。
- **界面接入**：`public/index.html` 增加顶栏 `#plugin-menu-btn`（「更多」）、侧栏 `#plugin-nav` 的「插件工具」区、右侧 `#plugin-inspector`、顶栏下拉 `#plugin-menu`。`public/src/app.js` 的 `renderPluginNav/renderPluginInspector/renderPluginMenu/syncInspectorMount/teardownInspector/toggleInspectorPanel/togglePluginMenu/closePluginMenu` 在贡献同步与启停/重载时更新：侧栏入口点击调用插件 `onClick`；右侧面板桌面与正文并排、窄屏以覆盖面板显示，和大纲互斥（打开一方会清理并关闭另一方），`mount` 返回的清理函数（或 `dispose()`）在关闭/切换/大纲打开/插件停用或重载时执行，重开启动全新实例；「更多」按分组显示插件菜单，无菜单时自动隐藏按钮，点击外部或 Esc 关闭。`public/styles/app.css` 增补三处样式与窄屏适配。
- **D5 功能贡献点（仍为「部分」，本轮补齐快捷键与菜单）**：`ctx.ui.addCommand` 的定义新增可选默认 `shortcut`；`public/src/app.js` 的偏好模型新增 `pluginShortcuts: { '[pluginId]:[commandId]': combo }`，修改经现有 `/api/user/preferences` 按用户保存并会做键/值清洗。全局键盘处理会让已启用插件的命令快捷键生效而不必打开命令面板；用户可在「界面与快捷键 → 快捷键 → 扩展命令快捷键」录制新组合键、按 Backspace/Delete 清除为显式禁用（不回退默认键）、恢复默认（删掉个人覆盖）；刷新后重新注册插件贡献并恢复绑定，停用插件后对应快捷键立即失效，重新启用后恢复。与输入框/编辑器等文本输入焦点隔离；命令面板仍列出每条命令及当前快捷键/说明。菜单已由 `addMenuItem` 补齐；**通用插件布局注册接口仍未提供**，所以 D5 不标「已实现」。
- **测试与验收**：`tests/editor-plugins.test.mjs` 增补插件界面贡献注册/顺序/三个返回取消函数清理与重注册测试；`npm test` **33 通过 / 0 失败**（API 6、模板 1、node:test 26：桌面 4、番茄钟 8、内容块 2、安全 1、实时协作安全 4、插件隔离 1、富文本 3、编辑器插件/三格式 2、界面贡献 1）。`node --check public/src/app.js public/js/plugin-host.js scripts/build.mjs`、`npm run build` 通过，主程序 `public/dist/app.js` 约 295.7 KB、编辑器引擎 `public/dist/editor-engines.js` 约 2.1 MB。
- **隔离浏览器验收（临时 fixture，不入库）**：全新 `_tmp/e2e-data`/端口 4399/Edge headless。用 `_tmp/e2e/zz-ui-fixture` 临时客户端插件（验收后已删除）与 `_tmp/e2e/contrib.mjs` 共 22 项全部通过：8 个插件就绪、侧栏插件入口、打开右侧面板挂载当前章节上下文、通过受限门面 `app.insertText` 真正写入编辑器并由 API 核对仅新增一句（原首句保留）、清理回调执行、重开全新实例、打开大纲卸载互斥面板、切到不存在章节关闭、返回章节重新挂载、「更多」按组显示两个动作、菜单动作关闭面板与独立动作、默认 `Ctrl+Alt+K` 直接触发与命令面板当前绑定/说明、快捷键设置显示归属与默认值、录制 `Ctrl+Alt+M` 保存偏好、旧键失效新键即时生效、刷新后持久且贡献恢复、Backspace 清除后默认键不回退、恢复全部默认、停用插件即时移除入口/面板/菜单并清理、停用期间旧键不触发、重新启用内容不丢且恢复默认快捷键/入口、390×844 下侧栏入口与右侧覆盖面板都可打开可点击；`ALL 22 CONTRIBUTION UI CHECKS PASSED; no page/console errors.` 临时脚本、依赖与测试数据均已清理，交付仓库只保留上述代码、单测、构建产物与界面截图。
- **交付素材**：`docs/screenshots/plugin-inspector.png`（右侧便签面板）、`plugin-inspector-inserted.png`（写入正文）、`plugin-more-menu.png`（更多菜单分组）、`plugin-shortcuts-palette.png`（命令面板快捷键）、`plugin-shortcuts-settings.png`（扩展命令快捷键区）。`README.md`、`docs/PLUGIN_GUIDE.md` 已同步新 API、快捷键、示例；本轮变更在收尾时提交。进度标注图仍为前一轮 29/17，D3 本次落地后实际已是 33 完成 / 12 部分 / 1 未开始。

## Goal 续作增量（D7 作用域设置收口；C2 成员生命周期、E1 内置主题验证）

- **D7 插件设置页（转为已实现）**：声明式 schema 表单现覆盖 `user / book / global` 三种作用域。`openSchemaSettings` 在管理员开启全局配置时正确提示并显示「全局」字段；普通成员即使 DOM 被篡改提交隐藏的 global 字段也会被服务端拒绝，客户端提交时也会跳过这些字段。勾选复选框时旁边的「开启 / 关闭」文案即时同步。新增 `tests/plugin-settings.test.mjs`，用临时 `settings-probe` 插件的 5 个字段验证默认值、用户隔离、书籍隔离及角色权限、全局管理员限制、非法值不部分写入、运行时立即读取新值、重启持久化与跨书 403。隔离浏览器 `settings-ui.mjs` 注册 owner 与普通编辑者两个账号，验证个人 / 书籍 / 全局设置保存、刷新恢复、访客权限提示和 390×844 移动端表单布局，最终 `ALL SETTINGS UI CHECKS PASSED`。截图：`docs/screenshots/plugin-settings-scoped-personal.png`、`plugin-settings-scoped-book.png`。
- **C2 书籍成员管理（转为已实现）**：新增 `tests/access-lifecycle.test.mjs`，在隔离的临时 multi 应用走通完整生命周期：书主添加编辑者/查看者 → 非成员 403 → 普通成员不能加人/改角色/踢人/转让 → 书主不能被直接删除或退出、不能借改角色绕过转让 → 查看者只读、升编辑者可写、降查看者立即只读 → 查看者主动退出后立即 403 → 不能转给非成员/自己/不存在用户 → 原书主移除编辑者后对方立即失去访问 → 转让给成员后原书主即时降为编辑者，仍可按编辑者权限写但失去管理权；新书主不能退出，原书主可以退出。对应前端按钮与真实接口沿用既有实现，本轮补齐逐项 API 验收。
- **E1 内置主题系统（转为已实现）**：四套内置主题均在 `public/styles/app.css` 定义完整语义 token 与组件样式：浅色 `light`、深色 `dark`、暖纸/护眼 `sepia`、高对比 `contrast`。`theme-check.mjs` 在隔离浏览器通过外观面板逐套切换并保存，校验 `--bg / --text / --accent / --paper` token 与 `body` 实际计算颜色一致，且刷新后仍保持最后选择；无页面错误。截图：`docs/screenshots/theme-sepia.png`、`theme-contrast.png`。
- **验证记录**：`node --check public/src/app.js public/js/plugin-host.js`、`npm run build` 成功；`npm test` **35 通过 / 0 失败**（API 6、模板 1、node:test 28；新增 `plugin-settings.test.mjs` 与 `access-lifecycle.test.mjs` 已接入默认测试命令）。其余仍需补齐的 ★ 项见下表，目标保持 active。

## Goal 续作增量（D8 插件版本与兼容声明收口）

- **D8 版本与兼容声明（转为已实现）**：新增 `src/compat.mjs` 定义 `APP_VERSION=0.2.0`、`LIBRARY_VERSION=2`、`PLUGIN_API_VERSIONS=[1,2]`、`PLUGIN_FORMAT_VERSIONS=[2]` 及 `parseSemver` / `compareSemver` / `normalizePluginCompatibility`。服务端在发现与激活前校验清单：`minAppVersion` 高于宿主、`apiVersion` 或 `formatVersion` 不受支持、版本格式或字段类型非法均拒绝。为兼容旧插件，省略 `apiVersion` 按 v1，省略 `compat` 按 `minAppVersion:0.0.0` / 当前格式 v2；显式声明才取得 v2 契约，未知更高 API/格式不会被默认值绕过。7 个内置插件与模板清单显式声明 `apiVersion:2`、`compat:{minAppVersion:"0.2.0",formatVersion:2}`。
- **拒载边界与界面**：不兼容插件保留在列表与启用偏好中，但 `active:false`、服务端入口/客户端 JS/编辑器提供者不加载；客户端加载器额外跳过 `compatibility.ok === false`。`/api/plugins`（含重载/启停响应）公开 `host:{appVersion,libraryVersion,formatVersion,pluginApiVersions,pluginFormatVersions}`，每项公开 `apiVersion`、`compat`、`compatibility:{ok,reasons}`；`/api/health` 公开 `version` 与 `libraryVersion`。插件管理卡片显示「兼容声明 / 不兼容」、API/书稿格式/最低宿主版本，不兼容时显示全部原因且没有设置入口；启停无法绕过。磁盘 `library.json` 版本高于当前支持则拒绝打开且原件不变；`src/server.mjs` 降级警告仍有效。
- **自动化验证**：新增 `tests/plugin-compatibility.test.mjs`（3 项）：语义版本/默认值/错误声明纯函数；隔离临时插件目录验证兼容/旧插件可加载、9 种不兼容清单均不激活且错误准确、开关不能绕过、合法插件可正常启停；local API 校验 health/plugin host 契约、7 内置显式声明、未知书库版本 99 拒开且不改写。该文件已接入 `npm test`，全量 **38 通过 / 0 失败**（API 6、模板 1、node:test 31）。
- **隔离浏览器验收**：在临时 `_tmp` 数据目录与端口 4399 加装不落库的 `future-editor`（API v3/格式 v9/最低翎 9.0.0）与旧声明 `legacy-note` 夹件，Edge headless 验证 9 张卡片中 7 内置 + 旧插件运行、不兼容卡片显示三项原因/不可用/无设置按钮且启停后仍不激活，同时真实创建纯文本章节、输入并通过 API 确认正文保存。结果 `COMPATIBILITY UI CHECKS PASSED`；浏览器脚本与临时插件均清理，仅保留 `docs/screenshots/plugin-compatibility.png`。
- **验证记录**：`node --check`（`src/compat.mjs`、`src/plugin-host.mjs`、`src/application.mjs`、`public/js/plugin-host.js`、`public/src/app.js`）、`npm run build`（主包 296.9KB、engines 2.1MB）成功；全量 `npm test` **38 通过 / 0 失败**。文档 `README.md`、`docs/PLUGIN_GUIDE.md` 已补宿主/插件/书稿三套版本契约及默认兼容规则，下表 D8 已更新为「已实现」。

## Goal 续作增量（D2 插件版本回滚、卸载归档与生命周期收口）

- **D2 插件生命周期（转为已实现）**：新增 `src/plugin-packages.mjs` 处理插件包指纹、文件校验/复制、快照目录安全边界；`src/plugin-host.mjs` 为每次成功加载的插件源码保留内容去重快照（普通保留最近 5 个版本，归档依赖的版本不淘汰），仅含源码不含插件数据。新增管理员 API：查询插件版本历史、按哈希回滚（当前哈希幂等、原子替换、失败恢复、完成后重载）、卸载（必须有当前源码快照，归档记录与快照保留，移除 `plugins/` 源码并停用，失败回滚偏好与归档）、恢复（只接受已保存哈希，先检查目标目录冲突绝不覆盖，成功后重新启用并重载）；非管理员拒绝管理操作。`src/application.mjs` 接入对应受保护路由。
- **界面与热更新**：`public/js/plugin-host.js` 暴露生命周期与权限状态；`public/src/app.js` 在插件管理卡显示当前/旧版「版本快照」、回滚二次确认、卸载确认、归档列表与恢复按钮。普通成员只能看到历史与禁用状态，不显示任何管理按钮。回滚当前正在使用的编辑器插件会重新挂载编辑器并保留当前章节；归档与回滚不删除书稿正文、协作状态、插件数据、插件设置或书稿中的插件内容。`public/styles/app.css` 补齐桌面/窄屏的版本快照与归档样式；`public/dist/` 已重建（主包约 306 KB）。
- **自动化验证**：新增 `tests/plugin-lifecycle.test.mjs`（2 项）覆盖源码指纹快照保留与去重、哈希校验/同哈希幂等、回滚往返、旧版包文件恢复、卸载前快照与归档、恢复及原目录冲突不覆盖、数据目录不动、跨重启归档与权限拒绝；已接入默认 `npm test`，全量 **40 通过 / 0 失败**（API 6、模板 1、node:test 33）。
- **隔离浏览器验收**：端口 4399、临时 `_tmp/e2e-env` 数据与源码副本（真实 `data/`、真实 `plugins/` 不动）中加载临时 `lifecycle-probe` v1/v2 与真实插件。13 项 Edge headless 检查通过：管理员热重载升级 1→2、回滚到 1、再次切回 2，源码与包内文件往返一致；卸载后归档显示保留 2 个插件数据文件，整页刷新后归档仍在但不会被扫描激活，恢复后接口、侧栏贡献、历史与数据原样回来；普通编辑者查看插件管理时历史只读、没有开关/卸载/回滚/恢复控件。另把内置纯文本编辑器插件临时升到 1.0.1 并重载，再经 UI 回滚到 1.0.0：同一章节保持打开，回滚前已落盘的三段修改全部保留，回滚后继续输入并由 `/api/chapters/:id` 确认持久化。全程无页面异常或 `console.error`。
- **交付素材**：`docs/screenshots/plugin-version-history.png`（当前/旧版快照与回滚）、`plugin-uninstall-archive.png`（卸载归档与数据保留统计）、`plugin-editor-live-rollback.png`（编辑器插件回滚后同一章节仍可编辑）。README 与 `docs/PLUGIN_GUIDE.md` 已同步管理行为、数据与源码分离、管理员边界；临时 E2E 脚本与测试数据在交付前清理，不作为运行时依赖。

## Goal 续作增量（D5 插件布局贡献点收口）

- **D5 功能贡献点（转为已实现）**：`public/js/plugin-host.js` 新增 `ctx.ui.addLayout({ id, name, description?, icon?, order?, preferences })`、布局槽 `slots.layouts` 与 `getLayouts()`。它只接受外观、排版与栏位白名单：5 个颜色、字体、字号/行高/圆角/编辑区宽度/侧栏宽度、侧栏收起、扩展面板位置（右/左/底部）、顶栏/工具栏/状态栏的排序与显隐；数值、长度、数组去重、危险字符等逐项校验，拒绝未知字段与可执行内容。返回值可注销；getter 返回按 `order` 升序的隔离副本并带提供插件名。至此命令面板、快捷键、菜单、导入导出、主题、受控写正文与通用布局注册均有对外接口。
- **界面与可回退语义**：`public/src/app.js` 在布局与主题页展示插件布局卡片（缩略预览、标签、归属、说明、套用/正在使用），也在命令面板注册「套用扩展布局：名称」。选中后立即应用并保存到用户 `pluginLayout`；基准布局 `pluginLayoutBase` 另外保存，连续换布局以最初基准重算不叠加。用户手动调整布局字段或套用个人主题方案会退出插件布局的自动跟踪并保留手动值；停用/卸载/加载失败时恢复基准，重新启用不偷套。布局不改写主题、自定义 CSS、快捷键、欢迎页、自动保存或已保存方案，个人方案快照也不记录跟踪字段。`public/styles/app.css` 增补桌面/窄屏卡片与预览样式，`public/dist/` 已重建。
- **自动化验证**：新增 `tests/plugin-layouts.test.mjs` 并接入默认 `npm test`，覆盖全部白名单字段、默认值、排序、名称修剪、副本隔离、移除/卸载清理及非法 id/名称/长度/数值/列表/样式值与危险字段拒绝。全量 **41 通过 / 0 失败**（API 6、模板 1、node:test 34）。`npm run build` 成功（主包约 321 KB、编辑器引擎约 2.1 MB）。
- **隔离浏览器验收**：临时 `layout-probe` 插件（含「夜航夜读」「晨间纸页」两套布局）在独立数据与端口 4399、Edge headless 下 15 项全 PASS：保存前不改变生效偏好；夜航方案 18 个布局字段生效且扩展抽屉实际贴左、侧栏收起；紧接套用晨间纸页后按原基线重算无叠加，底部全宽抽屉、暖纸楷体/字号/栏位精简生效；刷新保持；停用插件恢复用户自定义基线并保留 CSS/快捷键/个人方案；重新启用不自动套用；手动调大字号退出自动回退，此后停用/启用也不再强制回滚；命令面板搜索应用以当前手动布局为新基准；个人主题方案保存剔除跟踪字段且套用已有方案退出跟踪；390×844 下两张布局卡与按钮均在视口内、无横向溢出、无浏览器错误。截图：`docs/screenshots/plugin-layout-picker.png`。临时脚本与数据已清理，未改真实 `data/`。

## Goal 续作增量（E3 工作台布局、E5 工具栏定制收口）

- **E3 可调宽工作台**：`public/index.html` 新增侧栏右缘 `#sidebar-resizer` 与编辑纸右缘 `#editor-resizer` 两个语义化分隔手柄；`public/src/app.js` 用 Pointer Events 实现拖宽预览、松手持久到账号偏好，方向键粗调（侧栏 10 px / 编辑区 20 px）、`Shift` 细调（2 px / 10 px）、`Home`/`End` 到边界、双击恢复默认（292 / 820 px），并持续同步 `aria-valuenow`/`aria-valuetext` 与宽度气泡。侧栏宽度现在真正同时作用于侧栏和 `--sidebar-width` 工作区留白（范围 230–400 px），编辑纸宽度 560–1200 px；ResizeObserver 让编辑区手柄贴合纸张并在窄屏、专注模式、无活动章节或插件工作视图时自动隐藏。`public/js/plugin-host.js` 的插件布局白名单同步加入 `statusOrder`，`tests/plugin-layouts.test.mjs` 同步覆盖。
- **E5 可见即可拖的工作台定制**：偏好弹窗的顶栏、编辑器工具栏、底部状态栏全部改成可拖拽行（保留 ↑ ↓ 与显隐复选框），拖动时显示上/下插入线，落点修改草稿并退出插件布局自动回退跟踪；新增 `statusOrder` 用户偏好，状态栏六项（书稿字数、本章字数、插件状态、同步状态、保存时间、命令入口）可跨左右组统一排序并依序渲染，右组仍靠右对齐。`mergePreferences` 去重并补齐已知键、兼容旧偏好；「恢复全部默认 → 保存并应用」一并重置宽度、顺序与显隐。`public/dist/` 已重建（主包约 332 KB）。
- **自动化与构建**：`node --check public/src/app.js`、`node --check public/js/plugin-host.js` 通过；`npm run build` 成功；`npm test` **41 通过 / 0 失败**（API 6、模板 1、node:test 34）。本轮没有改后端协议，用户偏好仍走原有按账号接口。
- **隔离浏览器验收**：独立端口 4399 与 `_tmp/e2e-data`（未动真实 `data/`）的 Edge headless 验收 **11/11 PASS**：默认 292/820 px 与状态栏六项顺序；鼠标拖侧栏右缘 +40 px、拖编辑纸右缘 +60 px 后实际宽度/留白/气泡/ARIA 同步且落盘；方向键、Shift 细调、双击复位；顶栏将「插件顶栏动作」拖到「搜索」之后、隐藏回收站与管理并持久；工具栏将重做拖到撤销之前、隐藏图片按钮，状态栏将保存时间拖到同步之前、隐藏书稿字数与插件项，实际 DOM 顺序与视觉位置一致；整页刷新所有宽度、顺序、显隐保持；390×844 隐藏宽度手柄、收起桌面左侧留白、侧栏抽屉与定制顶栏/工具栏正常；恢复默认全部生效并持久化；全程无 pageerror/console.error。截图：`docs/screenshots/workbench-resize-editor.png`、`workbench-customized.png`、`workbench-layout-preferences.png`、`workbench-mobile-sidebar.png`。临时验收脚本、Playwright 与数据均在 `_tmp`，交付前清理，不作为 `npm test` 依赖。


## Goal 续作增量（2026-12-16 晚 · F3 自动备份与 F4 升级迁移安全）

- **F3 自动备份（已实现）**：`src/backup.mjs` 备份调度默认 6 小时检查、首次延迟 60 秒、仅保留最近 14 份自动快照；支持应用选项 `backupIntervalMs`（0 关闭）、`backupKeepAuto`、`backupInitialDelayMs`，状态接口与界面显示间隔、保留数、上次成功、下次检查。仅内容变化时创建，失败保留上次成功时间并记录 `lastError`，后续自动恢复；手动快照和 `pre-restore` 安全快照不计入自动淘汰。完整备份包含书稿、历史、协作、账户哈希、设置、插件配置、插件源码快照和数据；归档不递归自身。管理界面列表现在显示真实大小（修复误读 `sizeBytes` 导致 0.0 KB），恢复前自动生成当前状态完整安全快照，恢复后可反向回滚。
- **F4 升级迁移与恢复安全（已实现）**：新归档按 `chapters/history/collab/plugin-data/plugin-history` 等结构化根目录恢复；兼容只读旧平铺归档并自动归位，不修改旧归档、不误删新版本账号/插件源码快照；规范化路径并拒绝 `..`、空段/NUL/非法盘符、重复目标路径和未声明根目录，防止越界写入/覆盖。恢复前同样自动留存当前状态；恢复流程先收集并校验归档，再调用 `store.init()`、`core.resetCaches()`、认证重新 `auth.init()`、`pluginHost.reload()`，并写回 `onRestore` 钩子。前端恢复后刷新用户偏好与工作台（主题、宽度、布局、插件槽），无需手动刷新；SSE 收到重置事件和手动确认恢复路径均生效。
- **旧库迁移**：书库从 v1 升到 v2 前强制创建完整迁移快照，快照失败则硬中止、不改写原索引/章节并清理临时目录；迁移结果可追溯且重复执行不重复迁移。演练覆盖原版千余文件/大章节旧库、指定数据根快照完整、耗时合理；恢复后核验迁移前后书稿/插件数据。
- **自动化与构建**：新增 `tests/backup.test.mjs`（5 项）：定时去重/保留/失败恢复/停止、参数可配置与状态、大库 121 章 >10 MB 完整恢复与安全快照、旧平铺归档恢复后账号与插件数据不丢、路径穿越/重复目标拒绝。新增 `tests/migration.test.mjs`（3 项）：v1 升级前强制备份、备份失败硬中止、千余文件旧大库迁移演练。两者已接入默认 `npm test`；连同旧项 **49 通过 / 0 失败**（API 6、模板 1、node:test 42）。`node --check public/src/app.js src/backup.mjs src/store.mjs src/application.mjs` 通过；`npm run build` 成功，主包 `public/dist/app.js` 约 334 KB。
- **隔离浏览器验收（18 项）**：端口 4399 + 全新 `_tmp/e2e-data`；真实定时生成自动快照并下载解码确认内容为早期原稿 A；改正文 B、深色 940/310 -> 立即备份 -> 浅色 760/260 -> 界面确认恢复，正文 A、深色主题/940/310/CSS 变量无需刷新全部还原；恢复前安全快照含 B 并可下载解码；自动快照多轮后≤2份、手动/安全快照均保留；结果 `BACKUP F3/F4 UI E2E: 18 checks passed`，无 pageerror/console.error。截图：`docs/screenshots/backup-auto-policy.png`（自动策略/进度/真实大小）、`docs/screenshots/backup-restored-preferences.png`（恢复后正文与外观/宽度回滚）。临时脚本/数据均在 `_tmp`，不进运行依赖、不碰真实 `data/`；不宣称多年长期运行压测或停机补跑。

## Goal 续作增量（2026-12-16 晚 · G4 触屏与软键盘适配）

- **G4 移动端适配（已实现）**：`public/index.html` viewport 增加 `viewport-fit=cover, interactive-widget=resizes-content`；`public/src/app.js` 新增 `syncViewportMetrics()/bindViewportAdapter()`，用 `window.visualViewport` 与布局视口计算 `--app-height`、`--keyboard-height` 和 `html.keyboard-open`，应用、侧栏抽屉、扩展抽屉、右侧面板与弹窗随可视高度变化；键盘占用高度≥100px 且为窄屏时隐藏状态栏、缩小编辑区留白。修复 `revealEditorCaret()` 用错误元素引用的问题，改为 `els.editor?.contains(focused)`，在视口缩小/输入聚焦后自动滚动到当前光标；`public/src/editor.js` 新增 `ensureCaretVisible()`，按光标坐标、可视底边与吸顶工具栏安全区调整 `.main.scrollTop`，浮条/斜杠菜单按可视高度限位并随 `visualViewport` 变化重算；选中浮条与斜杠菜单在 `pointerdown`/`mousedown` 阻止默认焦点转移，触屏 tap 不再先丢失选区。
- **触屏界面**：`public/styles/app.css` 移动端工具栏改为单行横向触摸滚动并吸顶不透明，按钮高度/宽度≥40px、触屏优化；浮条按钮≥42px，斜杠项最小高度44px，输入/文本域用16px避免 iOS 自动放大；处理 `env(safe-area-inset-bottom)`、矮屏压缩顶栏。`public/dist/` 已重建（主包约336.9KB）。
- **隔离浏览器验收（8项）**：`_tmp/e2e/mobile-g4.mjs` 在 390×844、DPR2、`hasTouch/isMobile` 的 Edge headless + 临时隔离数据上全部通过：①初始化无横向溢出；②触摸打开抽屉，`#book-list` 原生触摸滚动，点选章节后自动收起；③Markdown 工具栏单行横滑（scrollW828/clientW364、scrollLeft约340），按钮40px；键盘输入首句+26段+末段定位标记，真实保存1262字；tap加粗首行且全文保留；④长文滚动后工具栏吸顶在顶栏下且不透明；⑤模拟叠加式软键盘 visualViewport 844→430：`--app-height=430px`、keyboard-height414px、状态栏隐藏、工具栏留在上方、末尾光标从808px自动滚到399px处于可见区；⑥键盘收起全部恢复；⑦模拟 `resizes-content` 布局视口844→500：应用高度500、顶栏48、状态栏隐藏、工具栏仍可见，恢复844；⑧富文本24按钮工具栏单行横滑，选中文字浮条6键≥42px不溢出，触摸加粗→`<strong>`落盘、高亮→`<mark>`、字号输入24→`font-size:24px`、触摸撤销撤回字号。全程无 pageerror/console.error。截图：`docs/screenshots/mobile-sidebar-drawer.png`、`mobile-markdown-toolbar.png`、`mobile-sticky-toolbar.png`、`mobile-soft-keyboard.png`、`mobile-rich-selection.png`、`mobile-rich-formatted.png`。边界：键盘由 `visualViewport` 覆盖与 `resizes-content` 两种模型仿真，已覆盖 iOS Safari 类叠加键盘与 Android Chrome 类缩小布局视口路径；未在真实手机上对全部 OEM 输入法/浏览器做兼容认证。

## Goal 续作增量（2026-12-16 晚 · C6 离线编辑与联网合并）

- **C6 离线继续写、联网自动合并（已实现）**：`public/src/editor.js` 的 `CollabProvider` 监听浏览器 `offline`/`online`：离线时标记 `offline`、关闭半开 WebSocket、取消重连计时器、拒绝 flush 等待并清除远端在线态，本地 Y.Doc 与 `y-indexeddb`（`ling-chapter-<章节id>`）继续接收编辑；`_scheduleReconnect`/`_connect` 在离线期间不启动，联网后重置退避并重连。`disconnect()` 同步 `synced=false` 并拒绝未完成 flush；`destroy()` 解绑窗口监听避免泄漏。
- **状态提示修复**：`public/src/app.js` 的协作 `onStatus` 原先只接受字符串，但提供器发出的是 `{status:'disconnected'}` 等对象，导致 UI 不显示离线。现统一取 `statusName = typeof status==='string' ? status : status?.status`，`disconnected` 立即显示「离线 · 可继续写」，`connected/connecting` 也能正确驱动重连状态；既有 reset/auth/权限关闭码仍在前面优先处理，不放宽任何权限。
- **隔离浏览器验收（6项）**：`_tmp/e2e/offline-c6.mjs` 使用两个独立 BrowserContext、全新隔离本地实例（端口4399、临时数据与插件副本），全部通过：①两端打开同章实时就绪；②A 实际断网，状态变「离线 · 可继续写」，追加「A离线补写：灯影里的旧信。」本地编辑器可见且写入 IndexedDB，服务端尚不含离线文字；③在线 B 追加「B在线同行：窗外起风。」并确认落盘、服务端只有在线分支；④A 恢复联网自动重连，Yjs 双向合并，服务端同时包含公共原文、B在线句、A离线句且完整无覆盖，A/B UI 同步显示合并结果；⑤静置后两侧与服务端仍一致、无重复/丢失/回弹；⑥全程无未处理页面异常/非预期控制台错误（重载/断网导致的资源中断与插件瞬时提示不作脚本错误）。
- **证据与边界**：截图 `docs/screenshots/offline-edit-continue.png`、`offline-reconnected-merged.png`、`offline-peer-converged.png`。测试用真实 Playwright `context.setOffline` 触发浏览器 offline/online 与真实 WebSocket/EventSource 断开，验证的是已打开页面的断网续写+联网合并；离线冷启动加载应用壳不在本项承诺内。跨浏览器（Firefox/Safari）真实断网仍属于发布前回归范围。

## Goal 续作增量（2026-12-17 凌晨 · G3 Capacitor Android 壳与调试 APK）

- **G3 Android 端（功能已实现并交付调试包；真机运行验收为发布前复核）**：新增 `capacitor.config.json`（appId `cn.ling.writing`、appName `翎`、webDir `mobile/www`、允许明文局域网连接）与 `mobile/www/index.html` 自托管连接引导页。Android 不内嵌 Node 服务：首次启动显示品牌引导页，用户填写自己的翎服务器地址；原生 `ServerUrlPolicy` 只接受 `http://`/`https://`，拒绝凭据/查询/片段，去掉末尾斜杠并限长 300；`MainActivity.load()` 从私有 `SharedPreferences` 取地址，用 `CapConfig.Builder.setServerUrl` 让 Capacitor 加载远程书房。原生 JS 桥只在没有已保存地址的随包引导页注入，远程页面不暴露；保存失败/拒绝均有中文反馈。手机端登录后复用响应式工作台、WebView 存储、IndexedDB 草稿与 Yjs 离线合并代码路径（与 C6 相同边界：已打开页面断网可继续写，联网自动合并；首次登录在线，断网冷启动应用壳不在承诺内）。
- **工程与品牌资源**：`npx cap add android` 生成可由 Android Studio 打开的工程，`android/app/src/main/AndroidManifest.xml` 声明联网与 `usesCleartextTraffic`（供同局域网 `http://电脑IP:4317` 首次连接；公网应使用 HTTPS 反代）；`scripts/android-icons.py` 从 `build/icon.png` 重建各密度品牌方形/圆形/自适应前景图标与横竖屏启动图，背景色 `#12372E`；`package.json` 增加 `cap:sync` / `android:sync` 并锁 Capacitor 6.2.4（Node 20 可用）。`android/build.gradle` 提供阿里云 Maven 优先与官方回退；离线构建需要 JDK 21、Android SDK Platform 34 / Build-Tools 34（本次只在 `_tmp` 临时下载，不进仓库）。
- **自动化验证**：`tests/android-shell.test.mjs` 4 项纳入默认 `npm test`：Capacitor 配置/Manifest/明文局域网声明、原生私有存储与桥边界、VM 执行引导页脚本验证 URL 白名单/保存/错误回显、工程依赖与品牌资源。`MainActivityTest` 用纯 JVM `ServerUrlPolicy` 验证合法 IPv4/IPv6/路径与拒绝非法协议、凭据/查询/片段、超长地址；因本机 Gradle `testDebugUnitTest` worker 在含中文路径下报 `ClassNotFoundException: GradleWorkerMain`，改用 JDK 21 `javac` + Gradle 缓存 JUnit 4.13.2 直接运行 `JUnitCore`：`OK (2 tests)`。另用 Edge 打开 `file://` 引导页并模拟 `LingAndroid` 桥，验证非法 scheme 中文提示、规范化保存地址、原生拒绝时显示原因并恢复按钮；无 pageerror，截图归档 `docs/screenshots/android-onboarding.png`。
- **APK 产出与校验**：`gradlew.bat --no-daemon assembleDebug` 成功（82 tasks）；`android/app/build.gradle` 版本对齐 `versionCode 2 / versionName 0.2.0`。最终 APK `3,951,444` 字节，SHA-256 `374D4518A1B4E3D237227E41DD1D1E15E656B1B78EA18A7B78B4ED7B06377503`，已复制到 `release/翎-Android-0.2.0-debug.apk`（`release/` 不入 Git）。`aapt dump badging` 确认 package `cn.ling.writing`、label `翎`、minSdk 22、targetSdk 34、INTERNET 权限；`apksigner verify` 确认 v1/v2 签名有效，Signer 为 `Android Debug`（**非发布证书**）；解包提取图标核对品牌图/圆形图与引导页随包资源。`node --check`、生产构建通过（主包约 337 KB），最终 `npm test` **53 项通过 / 0 失败**（API 6、模板 1、node:test 46）。
- **如实边界与未完成的设备验收**：本机 `Win32_Processor.VirtualizationFirmwareEnabled=True` 但 `HypervisorPresent=False`，`emulator-check accel` 返回 `Android Emulator hypervisor driver is not installed on this machine`（exit 6）；从腾讯镜像临时补齐 SDK/JDK 之外还下载解压了 emulator 37.3.10 与 API 30 system image、手工创建临时 AVD，软件模式启动又因宿主沙箱不能写 `%USERPROFILE%\.android\emu-last-feature-flags.protobuf.lock`（error 5）反复报错且无可用设备，已停止并清理。故**未声称已完成 APK 真机/模拟器安装、真实 WebView 连接书房或手机断网合并实测**；C6 的合并行为由桌面 Edge 双端真实断网验收证明，Android WebView 使用相同前端。发布前请在 Android 5.1+ 真机完成安装→引导→登录→编辑→断网续写→联网合并回归，并配置正式 keystore、发布构建/AAB、HTTPS 与隐私合规后再分发；Capacitor 安装带来的 npm audit 告警也应在发布前按可用升级路线复核。

## ★46 逐项状态（盘点日期 2026-12-16；G3 于 2026-12-17 收口）

状态口径：**已实现**=代码路径与界面具备，且有直接验证；**部分**=有可用实现但清单里的全部验收点未覆盖/未验证；**未实现**=本阶段尚未完成。

| 编号 | 项目 | 状态 | 说明 / 缺口 |
| --- | --- | --- | --- |
| A1 | 章节树增强 | 已实现 | 分卷/分章、拖拽排序、批量移动/删除、章节标签已有界面与 API；本轮 UI 覆盖建卷、移章、多章显示。 |
| A2 | 大纲与卡片 | 已实现 | 书稿梗概、情节卡片（标题/梗概/状态/关联章节/跳转）与保存；独立故事看板四列拖拽/移到自动保存、新增卡回到大纲补全、刷新持久、查看者只读、390px 横滑、深色主题均已隔离浏览器验收（见上方增量）。 |
| A3 | 全文搜索与替换 | 已实现 | 跨书/章/标签/格式检索；批量字面量替换（富文本 mark 保留、Markdown 验证、替换前快照、权限跳过）API+浏览器确认流程已测。 |
| A4 | 回收站 | 已实现 | 章节/书籍软删除与恢复、彻底清除；本轮实测章节软删→恢复及历史快照，书籍路径有后端实现。 |
| B1 | 可替换编辑器模块 | 已实现 | 纯文本、Markdown(CodeMirror6)、富文本(Tiptap) 三种格式均由独立编辑器插件提供，可单独启停/替换；停用或缺失时对应章节只读保护，不丢数据。其他插件作者可按 `addEditor` 约定注册同格式提供者，见上方增量。 |
| B2 | 富文本基础排版 | 已实现 | 标题 H1–H3、加粗、斜体、下划线、引用、列表、链接等工具栏；本轮验证加粗/段落持久、格式转换与展示，其他标记走同一 Tiptap 命令。 |
| B3 | 富文本增强 | 已实现 | 标题、字体、文字颜色、高亮、下划线、删除线、代码块、表格、链接/图片等工具栏/扩展与新增的字号 12–48px 均已接入；字号经浏览器实测，文字样式 canonical 有自动测试。图片上传/表格等既有控件本轮未逐项重跑浏览器回归，留作持续回归项。 |
| B4 | 便捷编辑 | 已实现 | 固定工具栏 + 选中浮动格式条 + 行首 `/` 斜杠块菜单（过滤、键盘/点击、按编辑器格式给项）；Markdown/富文本快捷键与撤销/重做均已实测并验证保存。核心内置，不含插件自定义斜杠项（属 D4）。 |
| B5 | 章节文档类型 | 已实现 | 每章可选纯文本/Markdown/富文本，可按书设默认；转换前自动历史快照。隔离浏览器验证纯文本→Markdown→富文本→纯文本往返及其他方向，保留字面量或排版并按目标规范化。 |
| B6 | 不丢数据 | 已实现 | 纯文本/Markdown/富文本编辑器插件停用或缺失时，章节只读展示服务端保存的原稿，可导出，不写回/不降级；整页刷新仍受保护，重新启用恢复原文及编辑。外观的旧 `richEditorEnabled=false` 开关继续保护富文本。 |
| C1 | 账号体系 | 已实现 | 注册/登录/退出/首次建主人账号/邀请码注册/会话 Cookie 已实现；登录与设备列表、单设备撤销、一键退出其他设备、修改密码过后撤销其他会话均有 API 测试与隔离浏览器验收。 |
| C2 | 书籍成员管理 | 已实现 | 添加覆盖已有成员返回 201 更新角色、查看者升编辑者后立即可写、降级立即只读；移除/主动退出即时拒访；书主不能被移除或退出，转让仅限现有成员且原书主降为编辑者并失去管理权；`tests/access-lifecycle.test.mjs` 全链路通过，前端按钮已接入对应接口。 |
| C3 | 权限角色 | 已实现 | 书主/编辑者/查看者三类角色；本轮实测只读成员看不到写入能力、API 拒绝持久修改，编辑者可写。评论者未做。 |
| C4 | 实时共同编辑 | 已实现 | Yjs WebSocket 同章协同，本轮实测所有者/编辑者分别输入后双方内容合并、历史恢复、重连；纯数据模型内置 CRDT。 |
| C5 | 在线状态 | 已实现 | awareness 在线成员、远端光标/选区及“此刻同在这一章”提示；本轮截图确认可见。 |
| C6 | 离线编辑 | 已实现 | offline/online 主动收口半开连接；断网继续写并持久到 IndexedDB，联网自动重连由 Yjs 双向合并；两独立浏览器上下文+真实断网完成并发追加冲突的 6 项系统化验收，无丢失、无重复、无覆盖回弹。 |
| C7 | 历史版本 | 已实现 | 保存前/转换/替换前自动快照、列表、纯文本预览、一键恢复（恢复前再留快照）、本轮新增并验证**行级对比当前**。 |
| C8 | 同步状态提示 | 已实现 | 保存中/已保存/已同步/在线/离线重连状态、只读徽标与错误提示；本轮多角色与重连场景可见。 |
| D1 | 独立插件目录 | 已实现 | `plugins/<id>/` 各自清单、服务端、客户端、样式；内置 7 个插件（4 个写作/示例 + 3 个编辑器引擎）按此结构。 |
| D2 | 插件生命周期 | 已实现 | 启用/停用/热重载、源码去重快照（最近 5 版）、版本回滚与再次切回、卸载前自动留档并保留插件数据/书稿、归档恢复防覆盖，均有 `tests/plugin-lifecycle.test.mjs` 与 13 项隔离浏览器验收；普通成员只读。 |
| D3 | 界面贡献点 | 已实现 | 顶栏按钮、状态栏组件、工具面板、命令/编辑器动作/设置页已有；本轮新增左侧「插件工具」导航入口 `addSidebarItem`、右侧上下文面板 `addInspectorPanel`、顶栏「更多」分组菜单 `addMenuItem`，以及完整工作视图（E8）。隔离浏览器验证挂载/清理/互斥/热更新/窄屏覆盖面板与侧栏入口。 |
| D4 | 编辑器贡献点 | 已实现 | `addEditorAction` 工具栏动作、`addEditorMenu` 选中浮动条、`addEditorCommand` 斜杠命令、`addEditorBlock` 富文本自定义内容块（默认卡片/自定义节点视图/更新/移除/停用只读保留）均在 Markdown/富文本实际浏览验收；canonical/HTML/Markdown/纯文本保留自定义块属性，已补 `richtext.test.mjs`。随后编辑器动作/菜单/命令扩展支持 `plain|markdown|rich` 三种章节（默认全部启用），供插件对纯文本章节提供工具栏/命令能力。 |
| D5 | 功能贡献点 | 已实现 | 命令面板、导入导出、主题注册（E7）、顶栏「更多」分组菜单 `addMenuItem`、插件命令默认可改绑快捷键（个人持久化/清空禁用/恢复默认）已有；本轮补 `ctx.ui.addLayout` 通用扩展布局注册（白名单校验、布局/主题页预览套用、命令面板切换、个人保存、基准快照/手动接管/停用恢复），`tests/plugin-layouts.test.mjs` 与 15 项隔离浏览器验收通过。 |
| D6 | 服务端插件接口 | 已实现 | 服务端 `ctx.route`、`/api/ext/<id>`、兼容 API 版本、受限核心与作用域存储；API/插件测试通过。 |
| D7 | 插件设置页 | 已实现 | 声明式 schema 自动表单覆盖 user/book/global 三种作用域；`tests/plugin-settings.test.mjs` 验证默认值与隔离、权限（global 仅管理员）、校验失败不部分写入、运行时读取和重启持久化；隔离浏览器验证 owner/普通成员、个人/书籍/全局字段、复选框文案和移动端布局。`addSettingsPage` 自定义页与旧式 `renderSettings` 回退已有探针验证。 |
| D8 | 版本与兼容声明 | 已实现 | `src/compat.mjs` + 服务端发现/激活前校验与客户端跳过不兼容清单；显式 API/格式/最低宿主版本、旧清单默认值、中文拒载原因、插件管理兼容徽标与开关不可绕过；`tests/plugin-compatibility.test.mjs` 3 项 + 隔离浏览器验收通过。 |
| D9 | 插件数据隔离 | 已实现 | 插件存储按插件及 user/book 作用域隔离，旧数据迁移认领逻辑已有；本轮旧测试通过。 |
| D10 | 官方示例插件 | 已实现 | 官方内置番茄钟、每日目标、导出全书、灵感收集箱（工具栏动作、声明式用户设置），以及本轮加入的纯文本/Markdown/富文本三个可替换编辑器引擎插件；扩展中心可独立启停并已验收。 |
| E1 | 内置主题系统 | 已实现 | 四套内置主题 light/dark/sepia/contrast 均有完整 CSS token；隔离浏览器逐套切换并从计算样式验证背景、文字、强调色、纸面颜色，刷新后主题选择持久。截图见 `theme-sepia.png`、`theme-contrast.png`。 |
| E2 | 外观自定义 | 已实现 | 强调色/背景/纸面/文字/字体/字号/行距/圆角/编辑宽度等偏好与实时应用，本轮持久化验证。 |
| E3 | 工作台布局 | 已实现 | 顶栏/工具栏/状态栏显隐与拖拽排序、侧栏与编辑纸宽度手柄（鼠标/触屏 Pointer Events 实现、键盘/双击/ARIA）、侧栏留白联动、390 px 隐藏及偏好持久均已隔离浏览器验收；既有扩展面板右/左/底部布局保留。 |
| E4 | 按用户保存布局 | 已实现 | 偏好经 `/api/user/preferences` 按账号持久化；本轮修改后刷新/重登保持已验证。 |
| E5 | 工具栏定制 | 已实现 | 顶栏、Markdown/富文本编辑器工具栏、底部状态栏的复选框显隐、原生拖拽排序与 ↑↓ 键盘回退全部实测；新增 `statusOrder` 六项统一排序并自动靠右，刷新与「恢复全部默认」均正确持久化；`statusOrder` 同步进入插件布局白名单单测。 |
| E6 | 多套布局与主题方案 | 已实现 | 可保存多套主题/布局并持久到账号偏好；套用方案保留当前自定义 CSS 与方案列表；命令面板可按名称一键切换并落盘，删除/刷新持久已隔离浏览器验收（见 E6 增量）。 |
| E7 | 插件注册主题 | 已实现 | `ctx.ui.addTheme` 完整主题 token、外观面板与顶栏切换可选、按用户持久化、禁用/异常回退内置主题；隔离浏览器验证通过并记录于上方增量。 |
| E8 | 独立插件页面 | 已实现 | `ctx.ui.addView` 沙箱 iframe 工作视图（无同源权限）、侧栏导航、返回写作、主题/通知/打开章节等受限消息；隔离浏览器验证跨源隔离和回退通过。 |
| F1 | 本地优先 | 已实现 | 服务端本地数据目录 + 浏览器 IndexedDB 草稿/协作缓存；本项目默认可离线启动在本机。 |
| F2 | 自托管服务器 | 已实现 | Node HTTP/WS 服务自托管，支持端口/监听地址/数据目录；**HTTPS 证书终止未内置**，需反向代理（部署注意）。 |
| F3 | 自动备份 | 已实现 | 默认 6 小时检查，仅内容变化时创建，自动保留最近14份（可配置，0关闭），手动/恢复前安全快照不淘汰；真实短间隔定时浏览器验收、下载解码、界面真实大小、安全快照与恢复均已验证；`tests/backup.test.mjs` 5项覆盖去重/保留/失败恢复/大库>10MB恢复等；边界是仅服务进程运行期间调度、不补跑停机周期。 |
| F4 | 升级迁移 | 已实现 | v1→v2 前强制完整快照，失败硬中止不改旧库，可追溯且幂等；`tests/migration.test.mjs` 3项含千余文件旧大库演练；备份恢复兼容旧平铺归档且保留新账号/插件快照，防路径穿越/重复目标；恢复同步重载服务端/浏览器偏好，18项隔离浏览器验收通过。 |
| F5 | 基础安全 | 已实现 | scrypt 密码哈希、HttpOnly/SameSite 会话、同源写校验、登录限流、会话过期/脱敏/撤销、全 API `no-store`；WS 握手鉴权/Origin/权限与失效即时断开均已自动化测试并有浏览器实测。公网部署的 TLS/审计仍为运维边界。 |
| F6 | 书稿权限隔离 | 已实现 | 书籍角色 API、Yjs 实时协作、插件路由/`ctx.bookStorage`/书籍设置全部按成员角色与 actor 校验；跨书、越级写入、移除后访问与只读不落盘已有测试。服务端插件仍属于管理员信任的可信代码，不是 OS 级恶意代码沙箱。 |
| G1 | 浏览器端 | 已实现 | Edge/Chromium 桌面与 390px 窄屏工作台已端到端实测；未覆盖 Firefox/Safari。 |
| G2 | Windows 桌面端 | 已实现 | Electron 38.8.0 桌面壳 + NSIS 安装包已构建；开发版/打包版/安装版冒烟通过，带内置本地服务离线可用、窗口状态/单实例/外链隔离、electron-updater generic HTTPS 配置与 URL 安全校验；**未签名、真实更新源升级回环未验证**。 |
| G3 | Android 端 | 已实现（调试包；真机验收待发布前复核） | Capacitor 6.2.4 Android 工程、品牌图标/启动图、自托管服务器引导页与原生安全 URL 策略已完成；`assembleDebug` 产出 `release/翎-Android-0.2.0-debug.apk`（3,951,444 bytes，SHA-256 `374D4518…377503`），包名/版本/SDK/权限与 v1/v2 debug 签名校验通过。`tests/android-shell.test.mjs` 4项入npm test，纯 Java URL策略 JUnit 2项通过，Edge模拟 `LingAndroid` 桥验证引导页交互。离线写作/联网合并复用 C6 经验证的同一前端；**受本机无可用 Android 加速运行环境限制，真机/模拟器安装与运行、手机断网合并和正式签名未实测**，是发布前复核项，不把 debug 包等同于商店发布认证。 |
| G4 | 移动端适配 | 已实现 | 390×844触屏8项浏览器验收：抽屉与目录原生触摸滚动、Markdown/富文本单行横滑工具栏、≥40/42px目标、长文输入完整落盘、吸顶工具栏、触屏浮条加粗/高亮/字号/撤销均生效；visualViewport叠加键盘与resizes-content两种模型下自动跟随并滚动到光标，收起无残留；真机OEM输入法兼容留作发布前人工复核。 |

**合计**：★46 项均有落地实现与对应验证证据（按上表逐行统计；功能实现口径 46/46）。其中 G3 已构建并交付调试 APK，真机运行/发布签名是明确的发布前人工复核边界，不把它写成已认证的商店成品。☆32 项未开始，均保留在 ROADMAP 后半。

## 本轮测试记录

- `npm test`：**53 通过 / 0 失败**（API 6、模板 1、node:test 统跑 46；新增 `tests/android-shell.test.mjs` 4项）。G4移动适配、C6 离线重连合并、F3/F4 备份恢复、G3 引导页模拟通过隔离浏览器专项验收，不改变默认测试计数；旧测试已迁移为兼容 v2 的多用户默认/本地模式。
- `npm run build`：成功，生成主程序 `public/dist/app.js`（约 337 KB）、编辑器引擎 `public/dist/editor-engines.js`（约 2.1 MB）与 `app.css`。
- D5 布局专项（本轮新增）：临时 `layout-probe` 与 `layouts.mjs` 在隔离环境完成 15 项 Edge headless 检查（详见上方 D5 增量），结果 `ALL LAYOUT CHECKS PASSED: 15`，无浏览器错误；临时脚本与测试数据属于 `_tmp`，不纳入提交。
- 隔离环境：`node src/server.mjs --port 4399 --data _tmp/e2e-data`，Edge headless + Playwright，多用户模式。
- 端到端（隔离数据从零开始）：`front-e2e.mjs` Part1 + `part2.mjs` Part2 完整通过，无 console/pageerror。覆盖注册/登录、偏好持久、建书/卷/章、Markdown/富文本编辑保存、刷新持久、格式转换、大纲保存与跳转、搜索、历史快照/恢复、回收站、导出下载、插件面板/设置/启停、管理邀请/备份、成员编辑与只读权限、协作者写入实时同步、移动端 390px。
- 专项：`replace-api.mjs` 验证 Markdown/富文本字面量替换、富文本 `<strong>` 与多段落结构保留、自动“批量替换前自动保存”快照及反向替换；`diff-ui.mjs` 验证历史对比按钮/行级 +1/−1 展示、删除/替换确认框。
- 插件专项（本轮新增）：`plugin-check.mjs` 在全新隔离数据上注册 owner、建书建章，验证 `[今日目标]`/`[收灵感]` 两个工具栏按钮在 Markdown→富文本转换后仍存在、点击能打开并高亮目标面板；插件管理显示 4 个内置官方插件；`灵感收集箱` schema 表单默认 `maxItems=200`、保存 10 后第 11 条返回 400 `INBOX_FULL`、提高至 15 后成功；临时探针验证 `addSettingsPage` 渲染自定义页、旧式 `renderSettings` 回退仍可用（测试结束自动删除探针）。结果 `PLUGIN CHECK OK`，无意外 pageerror/console.error。
- B6 专项（本轮新增）：`b6.mjs` 验证停用内置富文本后的只读保护、HTML/TXT 导出与净化、Markdown 继续可写、重新启用恢复原文、刷新保留偏好；结果 `B6 READONLY FALLBACK OK`，无浏览器错误。插件主题/沙箱视图（E7/E8）与编辑器便捷编辑（B4）专项见上面对应增量。
- 安全专项（本轮新增）：`security.test.mjs` 验证会话列表脱敏、单设备撤销、退出其他设备、不能越权撤销和改密后其他会话失效；`security-ui.mjs` 验证账号面板中 2 个会话撤销其他设备、3 个会话一键退出其他设备与当前设备保留，结果 `SECURITY UI OK`。
- F5/F6 实时安全收口专项（本轮新增）：`collab-security.test.mjs` 4 项验证 WS 鉴权、viewer 只读不落盘、权限降级/移除/退出/改密/撤销会话/停用账号即时断开与恢复权限后可再编辑；`plugin-isolation.test.mjs` 验证跨书插件路由、`bookStorage`、书籍设置与内置灵感收集箱均按成员角色隔离。浏览器 `security-ui.mjs` 与 `live-access.mjs` 通过，后者确认在线编辑者在降级时立即只读、被移除后无法保存/加载、当前会话撤销后回到登录页，`LIVE ACCESS E2E OK — no page errors`。
- D4 编辑器贡献点专项（本轮新增）：`d4-ui.mjs` 使用临时测试插件覆盖 `addEditorAction` / `addEditorMenu` / `addEditorCommand` / `addEditorBlock`，验证 Markdown 浮条/斜杠文本命令、富文本自定义卡片更新/移除/刷新持久、查看者只读动作、插件停用后只读回退与 canonical 原文保留、重新启用恢复渲染；结果 `D4 + EDITOR PLUGIN E2E OK`。临时探针插件已从仓库删除。
- D2 生命周期专项（本轮新增）：临时 `lifecycle-probe` + `d2.mjs` 在隔离环境验证管理员版本回滚/往返、卸载归档保留数据、刷新不偷载、恢复、普通成员只读、内置纯文本编辑器插件热升级后 UI 回滚且保留并继续保存同一章节正文；13 项 PASS，无浏览器错误。源码与数据均在 `_tmp/e2e-env`，真实环境未动。截图见上方 D2 增量。
- A2 故事看板专项（本轮新增）：`board.mjs` 验证独立四列看板、卡片拖拽改为已完成并用 API 对账、底部「移到」改列并持久、编辑返回大纲聚焦、新增卡补标题后保存与刷新保留、只读查看者无编辑控件、390px 手机横滑可到已完成；`board-dark.mjs` 验证深色主题可读（卡片深底浅字）。结果 `STORY BOARD E2E OK — no browser errors`、`DARK BOARD OK`。看板与截图记录见上方 A2 增量。
- E6 多方案专项（本轮新增）：`presets.mjs` 验证两套方案保存、草稿套用保留 CSS、保存/刷新持久、命令面板名称搜索并回车快速切换且 API 已落盘、再切回、删除方案后保存与刷新保持；结果 `E6 PRESETS E2E OK — no browser errors`。
- 桌面端专项（本轮新增）：`desktop-smoke.mjs` 在隔离 `LING_DESKTOP_USERDATA` / `LING_DESKTOP_DATA` 下对 Electron 开发模式、`release/win-unpacked/翎.exe` 以及 NSIS 安装出的 `_tmp/install-test/翎.exe` 分别通过冒烟（最后两次设 `DESKTOP_PACKAGED=1`）。安装包静默安装成功；测试环境里未观察到安装器登记系统卸载项/快捷方式，且静默卸载后 `_tmp/install-test` 有残留（可能受沙箱会话限制），最终工作区清理时直接删除了隔离测试目录；建议正式发布前在普通 Windows 用户桌面人工点一遍安装/卸载。截图：`docs/screenshots/desktop-windows.png`。
- C6 离线编辑专项（本轮新增）：`_tmp/e2e/offline-c6.mjs` 真实断网期间关闭半开 WS/SSE、界面提示离线可继续写且本地正文写入 IndexedDB；在线同行者先写，联网后两端与服务端由 Yjs 合并双方分支、公共原文保留且静置幂等，`OFFLINE C6 E2E: 6 checks passed`，无未处理异常/非预期错误。截图已归档 docs/screenshots/offline-*。
- 以上 E2E/专项核验依赖临时安装的 Edge/Playwright 环境，未纳入默认 `npm test`；`_tmp/` 为开发中间目录，接手时若已清理可按下述方式重建测试环境。

## 已知风险 / 优先续接事项

1. **功能★已收口，发布前验证仍需人工完成**：当前功能实现口径 46/46。C6 在两独立浏览器上下文真实断网→在线同行编辑→联网双向合并，6项通过；G4 在390×844触屏仿真+两种软键盘模型8项通过；G3 已产出调试 APK 并完成编译/签名/静态与引导页模拟验证，**尚缺真机/模拟器运行实测、实体设备断网合并回归与正式发布签名**。Windows 发布链路仍需代码签名、真实 HTTPS 更新源升级回环及普通用户安装/卸载复核；Firefox/Safari 与真实 Android OEM WebView需持续回归。自动备份仅在服务进程运行期间调度，不宣称停机补跑或长期压测；离线编辑均以已打开页面为前提，不承诺断网冷启动应用壳。
2. **自动化测试仍可继续扩充**：默认 `npm test` 已纳入桌面、番茄钟、内容块、安全、实时协作安全、插件隔离、插件版本兼容、插件生命周期、插件布局、插件作用域设置、成员生命周期、富文本格式、编辑器插件/三格式、插件界面贡献、自动备份与迁移安全、Android 壳共 **53 项**；多用户邀请/回收站/历史/批量替换与真实浏览器/设备场景仍以隔离 E2E/发布前人工验收为主。
3. **界面真实设备**：以 Chromium(Edge) 为主，G4/C6仿真与自动化通过；真实 Firefox/Safari、真实 Android OEM WebView/输入法/软键盘与真机断网需发布前人工复核。
4. **文档与截图**：README、ROADMAP、PROGRESS 已同步到 G3；Android 引导页截图 `docs/screenshots/android-onboarding.png`，APK 位于 release（不纳入 Git）。
5. **Git**：最新主要提交：三格式 `f3f91b2`、D3/D5 `681d52a`、D7/C2/E1 `b842422`、D8 `7778baf`、D2 `09eea23`、D5布局 `798889a`、E3/E5 `b7c5735`、F3/F4 `ce8f925`、G4 `8463a04`、C6 `dcd8535`；G3 收口提交见 `git log -1`（Android工程、mobile引导页、图标、测试、Capacitor依赖、README/ROADMAP/PROGRESS/引导截图）。改前端后先 `npm run build` 并提交 `public/dist/`；`release/` 与 `_tmp/` 均不入 Git；v0.1 检出于 `dff0ddc`。
