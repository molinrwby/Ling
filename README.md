# 翎 · 把故事写下去

一个本地优先、可自托管的多用户写作工作台：分书、分卷、分章写作，章节支持纯文本、Markdown 与富文本，编辑器核心本身可由插件提供，内置实时协作、历史快照与可扩展插件接口。书稿默认保存在你自己的电脑上。

![翎的 Markdown 写作界面](docs/screenshots/editor.png)

> 功能规划中的 **★46 项均已有落地实现**，并分别有自动测试、隔离浏览器回归或原生打包证据；逐项状态与验收口径以 [开发进度](docs/PROGRESS.md) 与 [功能路线图](docs/ROADMAP.md) 为准。Android 已交付可安装的调试 APK；本机没有可用的加速 Android 运行环境，真机安装、真机离线回归与正式签名发布仍是发布前复核项，不把编译通过等同于真机认证。

| 富文本编辑 | 历史版本对比 |
| --- | --- |
| ![富文本编辑界面](docs/screenshots/rich-editor.png) | ![历史版本与当前版本的行级差异](docs/screenshots/history-diff.png) |
| **成员与权限** | **全文查找与批量替换** |
| ![书籍成员与权限设置](docs/screenshots/permissions.png) | ![全文搜索并准备批量替换](docs/screenshots/bulk-replace.png) |
| **划词浮动格式条** | **斜杠块命令** |
| ![选中文字后出现的浮动格式工具条](docs/screenshots/floating-format-toolbar.png) | ![输入斜杠唤出的插入块菜单](docs/screenshots/slash-command-menu.png) |
| **故事看板** | **故事看板 · 深色主题** |
| ![把大纲情节卡片排成灵感、已规划、写作中、已完成四列的故事看板](docs/screenshots/story-board.png) | ![深色主题下的故事看板](docs/screenshots/story-board-dark.png) |
| **插件右侧面板** | **插件「更多」菜单** |
| ![插件在章节编辑器旁打开的叙事便签面板](docs/screenshots/plugin-inspector.png) | ![顶栏更多菜单按分组展示插件动作](docs/screenshots/plugin-more-menu.png) |
| **插件命令面板入口** | **插件快捷键绑定** |
| ![命令面板显示插件命令与默认快捷键](docs/screenshots/plugin-shortcuts-palette.png) | ![偏好设置中的扩展命令快捷键区](docs/screenshots/plugin-shortcuts-settings.png) |

### 故事看板

在大纲面板点击「看板」，可以把情节卡片按「灵感 / 已规划 / 写作中 / 已完成」四列排开（[手机窄屏截图](docs/screenshots/story-board-mobile.png)）。卡片可拖拽或从底部「移到」菜单切换进度，每次移动都会保存；书稿梗概与卡片正文仍回到大纲面板编辑，也可以从卡片跳到关联章节。只有可编辑的成员能移动、新增卡片；只读成员只能查看，移动端可横向滑动各列。

## 立即开始

需要 **Node.js 20 或更新版本**。

```powershell
cd Ling
npm install
npm start          # 自动构建前端并启动，默认 http://127.0.0.1:4317
```

也可以双击 `start.bat`（它直接启动已构建好的服务并打开浏览器；改过前端源码后请先执行 `npm run build`）。

常用参数：

```powershell
node src/server.mjs --port 4399 --host 127.0.0.1 --data D:\my-ling-data
node src/server.mjs --open                 # 启动后打开默认浏览器
```

多用户模式首次打开会引导创建书房的**主人账号**；之后成员通过邀请码注册，再由书主/管理员授予书籍权限。默认只监听本机。若要由多台设备访问同一书房，请在自己信任的网络内使用 `--host 0.0.0.0`，并先完成账号密码与 HTTPS 反向代理配置（见“已知边界”）。

### Windows 桌面版

仓库的 `release/` 目录中提供已打包的 Windows x64 安装程序 `Ling-Setup-0.2.0-x64.exe`（约 96 MB，未代码签名，首次运行可能出现 SmartScreen 提示）。桌面版内置同一套 Node 服务与网页工作台：启动时在回环地址的临时端口拉起本地服务，由 Electron 窗口加载，不要求先手动开浏览器，也不需要联网即可写作。书稿默认保存在桌面版的 Electron `userData/data` 目录；可用 `LING_DESKTOP_USERDATA` 指定独立配置目录，或在启动桌面版前设置 `LING_DESKTOP_DATA` 指定书稿目录。

```powershell
npm run desktop       # 以开发模式启动 Electron 桌面壳
npm run desktop:pack  # 生成 release/win-unpacked/翎.exe（免安装目录版）
npm run desktop:dist  # 生成 NSIS 安装包 release/Ling-Setup-0.2.0-x64.exe
```

打包只在发布机上执行，需要安装完整的开发依赖；Electron Builder 的二进制缓存需要可写。若 Windows 未开启“开发者模式”，它下载的旧版 winCodeSign 归档可能因无法创建 macOS 符号链接而解压失败，可预置可用的 `winCodeSign-2.6.0` 缓存，或按发布机网络情况设置 `ELECTRON_BUILDER_BINARIES_MIRROR`、`ELECTRON_BUILDER_CACHE` 与 `TMP`/`TEMP`。本工作区已生成并实测安装包；对普通使用者只需安装 `release/Ling-Setup-0.2.0-x64.exe`。

桌面版提供单实例锁、窗口尺寸记忆、外链交给系统浏览器、渲染进程 `sandbox + contextIsolation`、无 Node 集成。新版 Windows 安装版仅在 `LING_UPDATE_URL` 与安装包内 generic HTTPS 源匹配且配置签名发布者时检查更新。下载和安装分别确认，退出不自动安装。便携启动器不启用更新。旧安装包不包含这次改动，现有预览版未签名，未进行真实发布源升级。详见 [桌面预览说明](docs/DESKTOP-PREVIEW.md)。

![从安装包启动的翎 Windows 桌面版](docs/screenshots/desktop-windows.png)

### Android 版（Capacitor）

仓库的 `release/` 目录提供调试签名的 Android 包 `翎-Android-0.2.0-debug.apk`（约 3.8 MB，包名 `cn.ling.writing`，minSdk 22 / targetSdk 34；debug 签名只供测试，不是应用商店发布包）。

Android 端是连接**你自己的翎服务器**的 Capacitor WebView 外壳，不把 Node 服务或真实书稿打包进 APK。第一次启动是 [连接引导页](docs/screenshots/android-onboarding.png)：确保手机与电脑在同一可信局域网，在电脑上启动 `node src/server.mjs --host 0.0.0.0 --port 4317`（跨公网请使用 HTTPS 反向代理），安装并打开 Android 版，填写 `http://电脑局域网IP:4317` 后保存。原生层只接受 `http://` 或 `https://`、拒绝凭据/查询参数/片段并去掉末尾斜杠，将地址保存在应用私有的 `SharedPreferences`，随后由 `CapConfig.Builder` 重新载入该地址；只有随包的首次引导页获得受限的 `LingAndroid.saveServerUrl` 桥，远程书房页面没有原生写入接口。更换服务器时清除本应用数据会回到引导页。

进入书房后使用与浏览器相同的网页工作台、权限与离线缓存：页面已打开时断网可继续写，联网后由 Yjs 自动合并（与下述 C6 同一实现和边界；WebView 的两端真机断网未在本机实测）。首次连接/登录需要在线；断网冷启动从缓存加载应用壳不在当前承诺内，也不建议在公共网络上用明文 HTTP 传密码。

```powershell
npm run android:sync                         # 重建前端并同步 mobile/www 到 android 工程
cd android
.\gradlew.bat assembleDebug                  # 需要 JDK 21、Android SDK Platform 34 / Build-Tools 34
```

`android/` 中的 `MainActivity`、`ServerUrlPolicy` 与 `mobile/www/` 是可维护源码；`scripts/android-icons.py` 可从 `build/icon.png` 重建各密度品牌图标与启动画面。构建可用 Android Studio 或命令行 Gradle 完成；本工作区为离线构建临时在 `_tmp/` 准备了 SDK、Gradle 缓存与镜像脚本，没有放入仓库。构建调试包、`apksigner` 校验、界面模拟和 URL 策略测试均已留下记录；真实设备/OEM WebView、正式 keystore 签名、Google Play/AAB 发布不在已验收范围内。

## 现在能做什么

### 写作与内容

- **书架、分卷与章节树**：新建/修改/删除书籍，分卷，章节拖拽排序，支持批量选择、批量移动、批量删除、章节标签与回收站恢复。
- **三种章节格式**：每章可选纯文本、Markdown 或富文本，可按书设置默认编辑器并随时转换格式（转换前自动留历史快照，可对比与恢复）。纯文本不解析标题、加粗等标记，`<script>` 等字样按字面显示；Markdown 由 CodeMirror 6 驱动；富文本基于 Tiptap，支持标题、加粗、斜体、下划线、删除线、引用、列表、链接、图片、代码块、表格、高亮、文字颜色、字体与字号（12–48 px）等。
- **编辑器是可插拔插件**：内置纯文本、Markdown、富文本三个编辑器插件，可独立停用。某格式的编辑器插件未启用时，对应章节自动进入只读保护：显示服务端保存的原稿，可导出（富文本可导出排版 HTML 或纯文本），不写回、不降级、不覆盖；重新启用插件后恢复可编辑，原文与排版不变。旧版偏好“允许使用富文本编辑器”仍然生效：关闭后即使插件已启用，富文本章节也只读保护。
- **写作体验**：纯文本使用清爽的可协作编辑器但不解析 Markdown；Markdown 带语法高亮、格式工具栏、划词命令与常用快捷键；支持 **TXT / Markdown 自动分章导入**、**中文一键排版**（纯文本首行缩进/空行与标点整理、Markdown 结构保护）与 **打字机模式**（输入时光标居中）；三者均自动保存、支持本机离线缓存、浅色/深色主题与响应式宽度。
- **顺手的编辑体验**：划选文字会出现浮动格式条（加粗、斜体、删除线、行内代码；富文本另含下划线和高亮）；在行首输入 `/` 唤出斜杠块命令，可筛选并插入标题、列表、引用、代码块、分隔线，富文本还有正文段落、高亮与表格。支持键盘上下选择与确认，支持 Markdown 常用快捷键以及编辑器的撤销/重做；富文本工具栏的“字号”可为选中文字设置 12–48 px 字号，输入空值可恢复默认。
- **大纲与情节卡片**：给书稿写梗概、添加卡片、状态标记、关联章节并跳转。
- **全文查找与替换**：跨书跨章搜索标题、正文、标签，可按格式与当前书筛选；对符合筛选且有编辑权限的章节执行字面量批量替换，富文本保留段落与加粗等标记，替换前自动留快照。
- **历史版本**：旧稿/修改/格式转换/批量替换前会留下快照；可预览、查看“与当前版本对比”的行级差异、一键恢复并自动保留恢复前版本。
- **回收站**：软删除书籍或章节后可恢复，也可彻底清除。

### 账号、协作与权限

- 用户名/密码登录、邀请注册、退出登录；在「头像 → 账号与偏好 → 登录与设备」查看有效登录，可单独退出某个设备，或一键退出除当前设备外的所有登录。被撤销的设备立即失效，当前设备保持在线。
- 书房管理员可调整成员角色、停用成员、开关注册、生成/撤销邀请码、创建/下载/恢复备份、整库导入导出。
- 书籍成员角色：书主、编辑者、查看者；可添加/移除成员、修改角色、转让书主。只读成员无法写入正文。
- 同一章节通过 Yjs + WebSocket 实时协同，带远端光标/选区与在线成员提示；同步状态、断线重连提示。
- 正文在本地 IndexedDB 留协作状态，可用于断网后继续写与重连同步。

### 插件接口

扩展入口在顶栏「扩展」：

- 「工具」中显示已启用插件提供的面板，打开时会高亮定位到目标工具；
- 「插件管理」中可启用、停用、重新加载插件（修改后无需重启服务）。
- 「插件管理」会为成功加载的插件源码保留版本快照（按内容去重，常规保留最近 5 个版本；不含插件数据）。管理员可按插件回滚到旧版本；卸载前先自动保存当前源码快照，将插件目录归档并保留其插件数据、设置与书稿；归档可在原目录未被占用时恢复，不覆盖已有文件。普通成员只能查看版本历史。回滚当前正在使用的编辑器插件时会重新挂载编辑器，已落盘的正文与插件数据不会被删除。

![插件版本快照与回滚](docs/screenshots/plugin-version-history.png)

![已卸载插件的源码归档与数据保留](docs/screenshots/plugin-uninstall-archive.png)

内置 12 个插件位于 `plugins/`，包括 3 个可替换的编辑器插件与 9 个写作/阅读/协作扩展插件（当前应用版本 `0.3.3`，详见 [official-release-notes.json](src/official-release-notes.json) 与 [docs/handoff/HANDOFF.md](docs/handoff/HANDOFF.md)）：

每个新插件清单应显式声明宿主契约：`"apiVersion": 2`、`"compat": { "minAppVersion": "0.2.0", "formatVersion": 2 }`。当前翎支持插件 API v1/v2、插件书稿格式 v2；旧插件未声明 `apiVersion` 时按 v1 兼容，未声明 `compat` 时按 `minAppVersion: "0.0.0"` 与当前格式 v2 处理。宿主版本不足、API 或格式版本不受支持、声明格式非法时，插件保留启用偏好但不会激活，服务端接口与客户端入口都不会加载；插件管理会显示「不兼容」和具体原因，启停开关不能绕过校验。含不支持版本的磁盘书库也会在打开入口处被拒绝，避免以旧代码误写新数据。

| 插件 | 能力 |
| --- | --- |
| `editor-plaintext` 纯文本编辑器 | 纯文本章节引擎：逐行保留原文与字面符号，不解析 Markdown/HTML；支持协作与离线缓存。 |
| `editor-markdown` Markdown 编辑器 | Markdown 章节引擎：语法高亮、格式工具栏、划词命令、斜杠块与快捷键。 |
| `editor-richtext` 富文本编辑器 | 所见即所得章节引擎：Tiptap 排版、字体/颜色/字号/高亮/表格/图片及插件内容块。 |
| `character-cards` 人物设定册 | 作品人物卡、独立人物卡册、可视化自定义模板、好友分享以及正文关联（`Ctrl + 点击`打开人物卡）。 |
| `ai-writing-assistant` AI 写作台 | 正文右侧 AI 写作辅助面板与选区处理入口。 |
| `ebook-reader` 电子书架 | 我的书架与推荐书架、TXT/EPUB/PDF 阅读、移动端点击翻页与已授权书稿展示。 |
| `writing-friends` 写作好友 | 好友列表、聊天、荐书与 72 小时只读书稿分享。 |
| `music-companion` 随笺听 | 写作伴听播放器、每日推荐歌单与状态栏快捷控制。 |
| `daily-goal` 每日目标 | 顶栏/状态栏显示今日字数进度，工具面板设定每日目标并查看近七天；按保存时净增字数统计。 |
| `export-book` 导出全书 | 在浏览器内按章节顺序合并导出 TXT 或 Markdown，原稿不变。 |
| `pomodoro-timer` 番茄钟 | 专注/短休/长休计时、自定义节奏、服务端校准、今日与近七天统计；支持顶栏按钮、状态栏、面板与命令面板。 |
| `inspiration-inbox` 灵感收集箱 | 把句子、设定、片段收进当前书的收集箱；演示编辑器工具栏动作、声明式用户设置（每人可设每本书最多保留 10–500 条）与官方插件模板。 |

插件开发从 [插件开发指南](docs/PLUGIN_GUIDE.md) 与 [插件模板](plugin-template/inspiration-inbox) 入手：把模板文件夹复制到 `plugins/`，调整 `plugin.json`，然后在前端「重新加载插件」。每个插件拥有独立目录、服务端路由（`/api/ext/<id>/...`）、按用户/书籍隔离的持久化存储，以及客户端扩展点：

- **界面贡献点**：顶栏按钮、状态栏组件、工具面板、命令面板命令、章节编辑器工具栏动作（`addEditorAction`）、选中文字浮动格式条（`addEditorMenu`）、斜杠块命令（`addEditorCommand`）、富文本自定义内容块（`addEditorBlock`，支持默认卡片或自定义节点视图及停用只读保留）、完整主题包（`addTheme`）与独立工作视图（`addView`）；编辑器动作、菜单与命令可用 `docTypes` 声明支持 `plain`/`markdown`/`rich`（默认三种都可用），并支持只读成员开关；`ctx.ui.addEditor(def)` 可注册一种格式的完整编辑器实现（清单声明 `editor.type`，返回注销函数，同一格式存在多个提供者时按插件清单顺序采用第一个）；
- **侧栏、右侧面板与顶栏菜单**：`ctx.ui.addSidebarItem({ id, label, title?, icon?, order?, onClick })` 在左侧「插件工具」区加入导航入口，`onClick` 收到 `{ event, app, plugin }`；`ctx.ui.addInspectorPanel({ id, title, description?, icon?, order?, mount })` 在章节编辑器右侧打开独立面板，`mount(root, { app, plugin, close })` 可返回清理函数，收起/切换/插件停用或重载时调用，桌面与现有大纲互斥并排，窄屏以覆盖抽屉打开；`ctx.ui.addMenuItem({ id, label, description?, group?, order?, icon?, onClick })` 在顶栏「更多」菜单按分组列出动作，`onClick` 同样收到 `{ event, app, plugin }`。停用或重载后入口、面板和菜单即时移除，不会继续调用已卸载的插件；
- **带可改绑快捷键的插件命令**：`ctx.ui.addCommand({ id, title, hint?, keywords?, shortcut?, run })` 在保留原有命令面板入口之外，可由用户在「界面与快捷键 → 快捷键 → 扩展命令快捷键」为每个插件命令录制个人组合键、清除（显式禁用，不偷回退默认键）或恢复默认；绑定保存在账号偏好 `pluginShortcuts`，刷新/重登有效，停用插件后不触发，重新启用后恢复。顶栏「更多」菜单、侧栏、右侧面板、命令、快捷键与主题的接口与示例见[插件开发指南](docs/PLUGIN_GUIDE.md)；
- **插件布局方案**：`ctx.ui.addLayout({ id, name, description?, icon?, order?, preferences })` 注册可套用的外观、排版与栏位组合。布局只接受 `accent/bg/surface/paper/text/fontFamily/fontSize/lineHeight/radius/editorWidth/sidebarWidth/sidebarCollapsed/panelPosition/topbarOrder/topbarHidden/toolbarOrder/toolbarHidden/statusOrder/statusHidden` 白名单字段并逐项校验；不接收脚本、CSS、快捷键、个人主题方案或书稿字段。方案显示在「界面与快捷键 → 布局与主题」并可从命令面板应用，立即按当前账号保存。连续套用不同插件方案始终以套用前用户布局为基准、不层层叠加；手动微调或套用「我的主题方案」会退出自动回退跟踪；停用、卸载或加载失败时自动恢复套用前布局，自定义 CSS、快捷键、欢迎页与已保存主题方案不受影响。详见[插件开发指南](docs/PLUGIN_GUIDE.md#布局方案addlayoutdefinition)；
- **设置贡献点**：`plugin.json` 声明 `settings` schema 自动生成表单（`text`/`textarea`/`number`/`boolean`/`select`，支持 `user`/`book`/`global` 作用域），或注册完整自定义设置页（`addSettingsPage`）；服务端用 `ctx.settings.get(key, fallback)` 读取；
- **主题与工作视图**：插件主题 token 经校验后映射为界面配色，用户在外观中选择并按账号保存；停用/卸载提供主题的插件后自动回退到之前的内置主题。独立工作视图显示在左侧「插件工作台」，运行于无同源权限的沙箱 iframe，通过有限的 postMessage 与宿主交互（初始化/主题、提示、打开章节、打开设置、返回、调整高度），不能读取主页面 DOM、Cookie 或登录凭证。完整协议见[插件开发指南](docs/PLUGIN_GUIDE.md#完整主题包addthemedefinition)与[独立工作视图](docs/PLUGIN_GUIDE.md#独立工作视图addviewdefinition)。
- **示例**：`daily-goal` 演示只读友好的编辑器动作，`inspiration-inbox` 演示编辑器动作 + 持久化用户设置；`plugin-template/inspiration-inbox` 是同一份可复制模板；`editor-plaintext`、`editor-markdown`、`editor-richtext` 演示可替换章节编辑器。

服务端入口及 `client.js` 是实现者信任的本机代码，安装前请阅读源码；只有 `addView()` 创建的独立工作视图运行在额外的无同源权限沙箱 iframe 中。编辑器贡献、侧栏/右侧面板、菜单、快捷键、插件布局、受限门面与自定义块回退边界见[插件开发指南](docs/PLUGIN_GUIDE.md)。其余仍在收口的项目见 [开发进度](docs/PROGRESS.md)。

![插件管理中的兼容声明、旧插件默认值与不兼容拒载原因](docs/screenshots/plugin-compatibility.png)

![扩展布局方案：由插件提供，可在布局与主题中选择套用](docs/screenshots/plugin-layout-picker.png)

### 界面自定义

支持浅色/深色/暖纸/高对比主题、强调色、背景/纸面/正文颜色、字体、字号、行距、圆角、编辑区宽度、侧栏宽度、面板位置（右侧/左侧/底部）、顶栏/编辑器工具栏/底部状态栏的显隐与顺序、自定义 CSS、自定义快捷键组合、按用户保存偏好、多套个人主题预设，以及由已启用插件提供的扩展布局方案。

编辑纸右缘和侧栏右缘各有一个拖宽手柄：按住左右拖动可实时调整宽度，松手即保存到账号偏好；聚焦手柄后方向键每次调整（`Shift` 为细调），`Home`/`End` 到最小/最大宽度，双击恢复默认宽度。编辑区范围为 560–1200 px，侧栏为 230–400 px；窄屏、专注模式、未打开章节或位于插件工作视图时手柄自动隐藏。在「界面 → 布局与主题」与「工具栏与状态栏」中，顶栏按钮、编辑器工具栏按钮和状态栏项目都支持拖动排序、保留 ↑ ↓ 按钮与显隐复选框；状态栏的书稿字数、本章字数、插件信息、同步状态、保存时间、命令入口可按任意顺序重新排布，右侧状态组仍自动靠右。「恢复全部默认」会一并重置宽度、顺序与显隐。偏好弹窗中的改动在点击「保存并应用」后生效，弹出面板中的宽度手柄松手即保存。顶栏隐藏「插件顶栏动作」或状态栏隐藏「插件状态栏」只影响显示，不会关闭插件功能。

在「界面 → 我的主题」中可命名保存整套主题与布局；除弹窗中的「套用」外，按 `Ctrl+K` 打开命令面板并输入方案名即可一键切换，选择会立即保存到账号偏好。套用方案不会覆盖当前自定义 CSS，切换前若需关闭正在使用的富文本编辑器会先保存当前章节。

## 数据与备份

- 数据目录默认为项目的 `data/`，可用 `--data <目录>` 指定；首次启动自动创建。
- 一条命令备份整个数据目录也可以；应用内「管理 → 备份与恢复」支持完整备份、下载、恢复、删除与整库导入导出。完整备份包含书稿、历史与协作状态、账号及密码哈希、界面设置、插件配置/源码快照/数据；`backups/` 与迁移留档不递归进入备份。
- **自动备份（F3）**：服务运行期间默认每 6 小时检查一次，仅在书稿内容有变化时生成快照；自动快照按时间保留最近 14 份，手动备份与恢复前自动安全快照不随自动策略淘汰。管理面板显示当前间隔、保留份数、上次成功与下次检查时间。以 Node 方式嵌入时可用 `createApplication({ backupIntervalMs, backupKeepAuto, backupInitialDelayMs })` 调整参数，间隔传 `0` 可关闭定时。**边界**：调度依赖运行中的 Node 服务，停机期间不会补跑错过的周期。
- **恢复与升级迁移（F4）**：恢复前自动生成当前状态的安全快照，恢复后可再次回滚；恢复会重载服务器账号/插件缓存与浏览器书稿、主题、布局、宽度等偏好，无需手动刷新。新归档按结构化数据根恢复；旧版平铺归档只读兼容、自动归位，且不误删新版本中的账号与插件快照；拒绝路径穿越、重复目标路径和越界恢复条目。书库从 v1 升到 v2 前强制生成完整快照，快照失败则中止且不修改旧库；验证覆盖旧大书库迁移与 121 章、超过 10 MB 的书库完整备份和恢复。
- 账号密码使用 scrypt 加盐哈希；会话通过 HttpOnly Cookie 传递，浏览器端只保存随机令牌、服务端只存其 SHA-256 摘要；设备列表不回传令牌或摘要。写接口做同源校验，登录区域与 API 响应使用 `Cache-Control: no-store`，触发登录限流时返回带 `Retry-After` 的 429。
- 浏览器内的轻量草稿与偏好、协作缓存位于 IndexedDB / localStorage；重要书稿以服务器数据目录为准。

## 项目结构

```text
src/
  server.mjs        命令行、HTTP/WS 监听、优雅退出
  application.mjs   路由、鉴权、SSE/协作升级、静态资源
  core.mjs          书稿/章节/搜索/替换/历史等业务
  store.mjs         原子落盘、schema v2、软删除与迁移
  auth.mjs          用户、会话、邀请、密码
  access.mjs        书籍角色与权限
  collab.mjs        Yjs 协作房间、落盘与重新载入
  richtext.mjs      Markdown / Tiptap JSON / HTML / TXT 转换
  backup.mjs        备份、恢复与整库导入导出
  plugin-host.mjs   服务端插件发现、路由、作用域存储、热重载
public/
  index.html        工作台骨架
  src/app.js        主应用（界面、权限、搜索、历史、偏好…）
  src/editor.js     Markdown / 富文本编辑器与协作 Provider
  js/plugin-host.js 客户端插件宿主（沿用）
  styles/app.css    全部新版界面样式
  dist/             构建产物（npm run build 生成）
plugins/            内置示例插件
plugin-template/    可复制插件模板
scripts/build.mjs   esbuild 构建与静态资源复制
desktop/            Electron 主进程与桌面配置/安全辅助逻辑
build/              应用图标资源（PNG/ICO）
electron-builder.yml Windows 桌面打包配置（NSIS / 目录版）
capacitor.config.json Capacitor Android 壳配置（连接外部自托管服务器）
mobile/www/         Android 首次连接引导页（随包静态资源）
android/            Capacitor Android 原生工程、品牌资源与 Java 单元测试
scripts/android-icons.py 从品牌图标重建 Android 图标/启动画面（需要 Pillow）
release/            已生成的 Windows 安装包、免安装目录与 Android 调试 APK（开发构建产物，不纳入 Git）
docs/               ROADMAP.md、PROGRESS.md、PLUGIN_GUIDE.md、ROADMAP 截图与说明
tests/              API、模板插件、番茄钟、内容块、安全与桌面逻辑测试
_tmp/               开发时隔离测试数据与脚本（交付前清理）
```

## 测试与验证

```powershell
npm test          # API、模板、备份/迁移、插件兼容/生命周期/布局、番茄钟、内容块、安全、实时协作安全、插件隔离/设置/界面贡献、成员生命周期、编辑器格式/插件/转换、Android 壳，共 53 项通过（6 API + 1 模板 + 46 Node 测试）
npm run build     # 前端生产构建到 public/dist
```

本轮另在**隔离数据目录与端口 4399**（不接触真实 `data/`）用 Edge headless + Playwright 做过浏览器回归：注册/登录、偏好与刷新持久、创建书/卷/章、Markdown 与富文本编辑和保存、格式转换、大纲、故事看板（拖拽/移到/新增/刷新持久/只读/移动端/深色）、搜索与替换、历史快照/恢复/行级对比、回收站、导出下载、插件面板与启停、成员邀请/角色/只读限制/协作同步、管理备份、设备会话列表与撤销、浏览器窄屏。另验证了协作者在线时降级立即只读、移除成员后拒访、撤销会话即退出登录，以及插件接口按成员角色拦截跨书读写。验证只是开发期记录，脚本未作为 `npm test` 的运行依赖；实时安全/插件隔离的后端自动化已纳入 `npm test`。

桌面版另用真实 Electron 窗口做过隔离冒烟（独立 `LING_DESKTOP_USERDATA` 和 `LING_DESKTOP_DATA`）：验证开发模式与打包后的免安装版可启动本地服务、渲染进程隔离、首账号注册与书稿 API、外部导航拦截、日志输出，以及生成后的 NSIS 安装包能静默安装、安装出的 `翎.exe` 可正常运行；未接触用户原来的浏览器实例或书稿数据。

编辑器插件化另做了一轮隔离浏览器验收：确认扩展中心显示 7 个插件、纯文本/Markdown/富文本三种模式按正确引擎打开、字号 12–48 px 校验、三种格式相互转换（纯文本到富文本不解析标记，往返恢复字面原文）；逐一停用纯文本和 Markdown 插件后得到保存原稿的只读保护，整页刷新仍只读且服务端正文不变，重新启用后恢复编辑；停用富文本插件与旧偏好开关同样触发只读保护并可恢复。相关截图见 [字号工具](docs/screenshots/rich-font-size.png)、[编辑器插件管理](docs/screenshots/plugin-manager-editor-engines.png)、[纯文本编辑器](docs/screenshots/editor-plaintext.png)、[纯文本只读保护](docs/screenshots/editor-plain-plugin-disabled.png)、[Markdown 只读保护](docs/screenshots/editor-markdown-plugin-disabled.png)、[纯文本转富文本保留字面量](docs/screenshots/rich-from-plain-literal.png)。

侧栏导航、右侧面板、顶栏菜单与插件快捷键另用隔离端口 4399、临时测试插件和独立数据目录做了 22 项 Edge headless 验收（不进入真实数据）：校验入口/面板挂载与清理、通过受控门面写入正文且不丢原稿、与大纲互斥、菜单分组动作、默认快捷键及命令面板说明、录制/清除/恢复默认、刷新持久、运行中停用后即时移除且不再触发热键、重开后恢复、390px 手机覆盖面板与侧栏入口；全程无页面异常或 console.error。该临时验收脚本不作为 `npm test` 依赖。

D8 版本兼容另用隔离端口 4399 的临时 `future-editor`（API v3 / 格式 v9 / 要求翎 9.0.0）与无 `compat` 的 `legacy-note` 清单做 Edge headless 验收：7 个内置插件与旧声明插件正常运行，不兼容插件在界面显示三项具体原因、无设置入口且启停无法激活，3 个内置编辑器仍可用并能创建纯文本章节、输入并保存到服务端；无页面异常。对应 `tests/plugin-compatibility.test.mjs` 已接入默认 `npm test`。

插件设置与内置主题在隔离环境继续验收：`tests/plugin-settings.test.mjs` 覆盖默认值、用户/书籍/全局作用域隔离、角色权限、校验失败不部分写入、运行时读取和重启持久化；浏览器分别以书主和普通编辑者身份操作声明式表单，验证个人/书籍/全局保存、刷新恢复和 390px 移动端布局（截图：[个人设置](docs/screenshots/plugin-settings-scoped-personal.png)、[书籍设置](docs/screenshots/plugin-settings-scoped-book.png)）。`tests/access-lifecycle.test.mjs` 覆盖添加、改角色、移除、主动退出、转让书主以及各阶段的权限切换。四套内置主题逐套切换核对计算样式并验证刷新持久，见 [暖纸主题](docs/screenshots/theme-sepia.png) 与 [高对比主题](docs/screenshots/theme-contrast.png)。

插件版本回滚与卸载归档另在隔离数据目录和端口 4399 用临时 `lifecycle-probe` 插件做了 13 项 Edge headless 验收：版本 1 → 2 热重载、旧版快照回滚及再次切回、卸载后源码移出插件目录但 2 个插件数据文件保留、刷新后归档仍可恢复、恢复后接口与侧栏贡献恢复；当前使用的纯文本编辑器插件升级后回滚，同一章节保持打开、已保存正文一字不少且仍可继续写入并落盘；普通成员只能查看历史，没有回滚/卸载/恢复按钮。`tests/plugin-lifecycle.test.mjs` 覆盖内容去重与版本保留、哈希校验/同哈希幂等、往返回滚、卸载前快照与归档恢复/目录冲突、普通成员拒绝等后端路径，已接入默认 `npm test`。全程无浏览器异常。

D5 插件布局贡献另用隔离数据和临时 `layout-probe` 插件做了 15 项 Edge headless 验收：两套布局卡片及预览展示、套用前不改偏好；套用「夜航夜读」后字号/行高/配色/宽度/侧栏收起/顶栏与工具栏重排/状态栏隐藏等 18 项布局字段生效，扩展抽屉实际贴左；连套「晨间纸页」以原基线重算不叠加，底部全宽抽屉生效；刷新持久；停用插件恢复原布局并保留自定义 CSS、快捷键、方案；重新启用不偷套；手动改字号/命令面板再套用/套用个人主题方案均正确更新或退出自动回退；390×844 下布局卡片与操作按钮均在视口内且无横向溢出。对应 `tests/plugin-layouts.test.mjs` 覆盖白名单、字段约束、危险值拒绝、排序与注册副本隔离、移除与卸载清理，已接入默认 `npm test`。

E3/E5 工作台布局与工具栏定制另在隔离数据目录和端口 4399 做了 11 项 Edge headless 验收：默认宽度 292/820 px 与状态栏六项顺序正确；鼠标拖动侧栏右缘 +40 px、编辑纸右缘 +60 px 后实际布局、实时数值标签、ARIA 数值和账号偏好同步变化；方向键、Shift 细调、双击恢复默认有效；顶栏、编辑器工具栏、状态栏行支持原生拖拽，所见即所得地重排并隐藏指定项目，刷新后保持；390 px 下宽度手柄隐藏、页面无左侧留白且抽屉仍可打开；「恢复全部默认 → 保存并应用」会将宽度、排序和显隐写回默认并持久化，全程无页面脚本错误。对应截图：[拖动编辑区宽度](docs/screenshots/workbench-resize-editor.png)、[刷新后保持的自定义工作台](docs/screenshots/workbench-customized.png)、[顶栏拖拽设置](docs/screenshots/workbench-layout-preferences.png)、[窄屏抽屉](docs/screenshots/workbench-mobile-sidebar.png)。临时验收脚本不纳入默认 `npm test`；`tests/plugin-layouts.test.mjs` 已同步覆盖新增的 `statusOrder` 布局字段，`npm test` 当时为 **41 项通过**；F3/F4 加入后见下一段与最新计数。

F3/F4 自动备份与迁移安全另在隔离数据目录和端口 4399 做了 18 项 Edge headless 验收：临时 owner 建书写入原稿 A；调度器真实计时产生自动快照，下载并解码归档确认快照内是 A 且数据根完整；界面显示自动策略、上次成功和下次检查。把主题/宽度改成深色 940/310，再点「立即备份」并确认新手动快照大小为真实值；随后把正文改为 B、外观改成浅色 760/260，再从界面确认恢复：服务端正文确实回到 A，浏览器不刷新即恢复深色主题、940/310 宽度与 CSS 变量；恢复前自动生成的安全快照包含被覆盖前正文 B 和完整数据根；多轮计时后自动快照始终不超过保留上限，手动快照和安全快照不被淘汰；全程无 pageerror 或 console.error。截图：[自动备份策略与真实大小](docs/screenshots/backup-auto-policy.png)、[恢复后正文/主题/宽度立即回滚](docs/screenshots/backup-restored-preferences.png)。`tests/backup.test.mjs` 5 项覆盖定时去重/保留策略/失败恢复/停止、参数可配与状态接口、大库恢复及安全快照、旧平铺归档归位且保留账号与插件快照、路径穿越与重复目标拒绝；`tests/migration.test.mjs` 3 项覆盖 v1 升级前强制快照、快照失败硬中止、大于一千文件/章节的旧大库迁移演练。连同本轮新增 8 项，`npm test` 最新为 **49 项通过**。

G4 移动端适配在 390×844 的触屏上下文完成 8 项 Edge headless 验收：抽屉目录以真实触摸滚动、点选章节后自动收起；Markdown 与富文本的长工具栏都单行横向滑动，按钮至少 40px；长文输入与保存完整落盘，吸顶工具栏保持不透明；富文本选中浮条按钮至少 42px、不溢出屏幕，触摸加粗、高亮、字号（对话框输入 24px）与撤销逐项落盘。「软键盘弹出」通过两种视口模型验证：叠加式键盘使 `visualViewport` 高度从 844 降到 430 时应用、工具栏、主区随动并自动把末尾光标滚到键盘上方，`resizes-content` 把布局视口缩到 500px 时也能保持编辑；键盘收起后恢复完整高度且没有残留位移。截图：[抽屉目录](docs/screenshots/mobile-sidebar-drawer.png)、[Markdown 触屏工具栏](docs/screenshots/mobile-markdown-toolbar.png)、[吸顶工具栏](docs/screenshots/mobile-sticky-toolbar.png)、[软键盘叠加视口](docs/screenshots/mobile-soft-keyboard.png)、[富文本选中浮条](docs/screenshots/mobile-rich-selection.png)、[触屏排版结果](docs/screenshots/mobile-rich-formatted.png)。真实设备的系统输入法、OEM 浏览器与横竖屏切换仍建议发布前人工过一遍，不把桌面仿真相对于真机的兼容性当作已完成认证。

C6 离线编辑与重连合并另用两个独立浏览器上下文、隔离本地实例和 Edge headless 做了 6 项系统化验收：两窗口打开同一 Markdown 章节并同步；A 真实切到离线后，旧 WebSocket/SSE 连接被主动收口并立即提示「离线 · 可继续写」，A 输入的「A离线补写：灯影里的旧信。」出现在编辑器和 IndexedDB（`ling-chapter-<章节ID>`），而服务端仍只有公共原文与 B 的在线分支；B 在线输入的「B在线同行：窗外起风。」先落盘；A 恢复联网后自动重连并由 Yjs 双向合并，A、B 与服务端最终都含公共原文及双方句子，服务端保存为公共原文后先 B 后 A 的段落且无覆盖、无重复；静置后仍保持收敛、无回弹，全程没有未处理页面异常或非预期控制台错误。实现上，`public/src/editor.js` 的协作提供器监听 `offline`/`online`：离线立即断开半开 WebSocket、取消重连并清除远端在线态，本地 Y.Doc/IndexedDB 继续接收编辑；联网重新建立连接并走 Yjs 同步。`public/src/app.js` 统一解析协作状态的字符串/对象载荷，修复原先断线事件未驱动离线提示的问题。截图：[断网后继续写](docs/screenshots/offline-edit-continue.png)、[重新联网后双方文字合并](docs/screenshots/offline-reconnected-merged.png)、[另一在线协作者看到相同结果](docs/screenshots/offline-peer-converged.png)。临时文件夹和测试数据不纳入提交；Firefox/Safari 的真实断网仍属于跨浏览器发布前回归范围。

G3 Android 壳交付与验证：Capacitor 6.2.4（适配本机 Node 20）生成 Android 原生工程；`MainActivity` + 纯 JVM `ServerUrlPolicy` 实现安全的自托管地址引导与凭据隔离；`tests/android-shell.test.mjs` 4 项静态/引导页逻辑自动测试纳入默认 `npm test`（含在 `node:test` 46 项中），`MainActivityTest` 2 项 JUnit 经 JDK 21 直接执行通过。`assembleDebug` 产出最终 `app-debug.apk`（3,951,444 bytes，versionName 0.2.0，SHA-256 `374D4518A1B4E3D237227E41DD1D1E15E656B1B78EA18A7B78B4ED7B06377503`），`aapt` 核对包名/应用名/版本/SDK/权限，`apksigner verify` 确认 v1/v2 签名有效且为 Android Debug 证书；解包核对品牌图标和内置引导页。另用 Edge 打开内置引导页，配合模拟 `LingAndroid` 桥验证拒绝非法协议、规范化保存地址、原生拒绝时中文反馈并恢复按钮，无 pageerror，截图归档 [Android 连接引导页](docs/screenshots/android-onboarding.png)。**验证边界**：尝试从镜像下载临时 Android 模拟器做安装冒烟，但本机 `HypervisorPresent=False`、`emulator-check accel` 返回未安装 hypervisor 驱动，软件模式又因宿主锁文件权限不可用；未能在本轮声称已实测 APK 启动、WebView 连接和手机断网合并。后三项须在真实 Android 设备（Android 5.1+）或可用模拟器人工验收；C6 的浏览器双端断网合并、G4 的移动触屏/软键盘仿真与构建/签名/静态检查均独立通过。

## 已知边界与后续计划

- **功能已覆盖全部 ★46，但发布验证仍有明确边界**：完整逐项证据见 [docs/PROGRESS.md](docs/PROGRESS.md)。Windows 桌面安装包与 Android 调试 APK 均已构建；纯文本/Markdown/富文本三种可替换编辑器插件、插件版本兼容/回滚、工作台布局定制、移动端触屏/软键盘仿真、离线断网重连合并、自动备份与升级前强制快照均已落地。**Android 的调试包未在实体设备上做安装/联网/断网回归，也未配置正式发布签名与商店打包**；离线合并验证在桌面 Edge 浏览器完成，Android WebView 复用的是同一套代码路径。Windows 安装包未签名，自动更新只有配置与本地校验，未完成真实签名更新源的端到端升级验证；移动与离线浏览器验收基于 Chromium/Edge，不代替全量真机/跨浏览器认证。自动备份只在服务进程运行期间调度、不补跑停机周期。离线编辑以已打开的页面为前提，断网后从冷启动加载应用壳不在本项承诺内。
- **☆32 项定位为后续候选**：如 AI 辅助、资料库、EPUB/PDF/DOCX、评论批注、多存储备份、主题市场等，只记在 [docs/ROADMAP.md](docs/ROADMAP.md)，当前未实现。
- **部署安全**：默认仅本机。对局域网/公网开放前请自行配置 TLS、反向代理、防火墙和强口令策略；目前未做面向公网的安全审计与压力测试。
- **插件信任边界**：插件服务端代码在当前 Node 进程权限内运行、客户端入口在当前页面权限内运行；只有插件注册的独立工作视图位于无同源权限的沙箱 iframe。请只安装可信插件。
- **格式与兼容性**：数据为 JSON/Yjs/插件私有文件，建议升级前在管理面板备份。当前 `0.2.0` 的插件 API 为 v1/v2、插件书稿格式为 v2；`apiVersion` / `compat` 不符或声明非法会拒载并在插件管理提示，缺省的旧清单按兼容默认值运行，但不会获得尚未推出的新 API 或新书稿格式能力。
