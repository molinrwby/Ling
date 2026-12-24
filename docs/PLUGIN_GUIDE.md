# 翎插件开发指南

## 本地开发署名

凡在本设备上开发、维护或打包的翎插件，`plugin.json` 顶级 `author` 字段统一署名为 **翎羽**。新建插件、复制模板或升级已有本地插件时，必须保留或改为 `"author": "翎羽"`；署名仅表示本设备开发归属，不改变云端启停规则、插件权限或发布授权。

### 0.2.4 开发版：驾驶舱卡片

在客户端 `activate(ctx)` 中用 `ctx.ui.addDashboardCard?.({ id: 'summary', title: '写作摘要', mount(root) { root.textContent = '今天写一点'; } })` 注册。卡片默认隐藏，用户可在「自定义首页」启用并排序。`mount(root)` 可返回清理函数，在离开首页或重新渲染前释放监听器和定时任务。注册函数也返回注销函数，可从 `activate` 返回。渲染在主界面中运行，与工具面板一样只适用于可信插件；卡片不扩大服务端书稿访问权限。旧版宿主没有该接口，使用可选链即可安全跳过。

首个正式开发基线：翎 `0.2.3`（Git 标签 `v0.2.3`）。新插件建议声明 `apiVersion: 2`；如依赖此版的行为，可在 `compat` 中声明 `minAppVersion: "0.2.3"`，当前 `formatVersion` 为 `2`。

翎的插件是放在 `plugins/` 下的普通文件夹，不需要打包、不需要安装依赖、不需要改主程序。一个插件可以只有浏览器界面，也可以只有服务端接口，或者两者都有。

- 只想先跑起来：看[三分钟上手](#三分钟上手)。
- 从交互样例做到可回退的交付：看[插件开发流程](PLUGIN_WORKFLOW.md)。
- 想直接改一个完整示例：打开 [plugin-template/inspiration-inbox](../plugin-template/inspiration-inbox)（同时演示界面、接口、存储和事件）。
- 想看一个可替换的章节编辑器插件：读 `plugins/editor-plaintext`、`plugins/editor-markdown`、`plugins/editor-richtext`（各自一个清单和一个入口，按 `editor.type` 注册对应章节格式的编辑器引擎）。
- 想看一个更完整的内置插件：读 `plugins/pomodoro-timer`（服务端权威倒计时与到期结算、顶栏按钮、状态栏倒计时、工具面板、三条命令、多标签页同步，以及深色/手机适配）。
- 想了解每个字段与钩子：继续读下面的[插件清单](#插件清单-pluginjson)、[浏览器端 API](#浏览器端-api)、[服务端 API](#服务端-api)。
- 好友、电子书房等插件需要展示作者主动授权的书稿：看[书稿插件授权与读取 API](BOOK_PLUGIN_ACCESS.md)。不要用普通书库接口或跨账号资料接口代替此授权。

> 插件产物应是可信的本地代码：服务端插件在 Node 进程中拥有完整文件系统与网络能力，`client.js` 拥有当前页面的 DOM 和同源接口访问能力。请只安装和启用你信任的插件。`addView()` 注册的**独立工作视图**额外运行在无 `allow-same-origin` 的沙箱 iframe 中，只能收到只读的主题/语言信息并通过有限的 `postMessage` 消息与宿主交互，不能读取主页面 DOM、Cookie 或登录凭证。

## 强制规则：连接云端书房时，插件启停以云端为准

- **凡与服务器交互、影响共同协作或影响云端书稿状态的插件，必须支持由云端书房决定是否启用。** 客户端应通过宿主的插件生命周期加载插件，不得自行绕开启停管理。纯客户端、完全离线且不影响共同协作的插件不受此条限制，可以由个人客户端本地管理。
- **个人客户端连接云端书房时，对受本条约束的插件必须优先遵循当前书房返回的插件状态与设置。** 云端停用或未提供的插件不得在该书房中激活；客户端已安装、曾启用或清单声明 `defaultEnabled: true`，都不能覆盖云端决定。尚未取得当前书房的插件状态时，不得用本地默认值或其他书房的状态代替。
- 云端停用插件后，客户端同步状态时必须卸载其界面和命令，并清理插件自行创建的监听器和后台任务。个人偏好只能在云端允许的范围内生效；只有独立本地书房才以本地启停配置为准。

验收时至少验证：客户端本地已启用、云端停用同一插件时，连接该云端书房后插件不运行、入口不显示；云端重新启用后，兼容的客户端可正常加载。

## 三分钟上手

1. 在隔离开发实例中，把 `plugin-template/inspiration-inbox` 整个文件夹复制到 `plugins/` 下。目标已有同名内置插件时，不要覆盖；改用独立插件目录测试，或先为模板分配新 `id`：

   ```powershell
   Copy-Item -Recurse "plugin-template\inspiration-inbox" "plugins\inspiration-inbox"
   ```

2. 打开翎（`npm start` 或双击 `start.bat`）。

3. 在顶栏点「扩展」→「插件管理」→「重新加载插件」。列表里出现「灵感收集箱 · 运行中」即成功；如果失败，卡片会用红字显示原因，终端也会有 `[plugin:...]` 日志。

4. 试一下它提供的四个入口：
   - 顶栏新出现「✦ 灵感箱」按钮；
   - 底部状态栏出现「灵感 0」；
   - `Ctrl/Cmd + K` 搜索「灵感」可以看到「打开灵感收集箱」命令；
   - 点按钮后在抽屉面板里添加一句灵感，刷新页面或重启服务后内容仍在。

插件的加载、停用、重新加载都在「插件管理」里。改动插件文件后重新加载即可（热重载说明见[重新加载与缓存](#重新加载与缓存)），不需要重启整个翎。调试时在浏览器按 F12 看控制台与 Network；服务端日志在运行服务的终端。

## 目录与入口

```text
plugins/
└─ my-plugin/               文件夹名随意，建议与插件 id 一致
   ├─ plugin.json           必需：插件清单
   ├─ server.mjs            可选：服务端入口，由 manifest.server 指向
   ├─ client.js             可选：浏览器端入口，由 manifest.client 指向
   └─ client.css            可选：样式，由 manifest.styles 列出
```

- 只有 `plugins/` 的**一级子文件夹**会被扫描；以 `_` 或 `.` 开头的文件夹直接忽略。
- 每个入口文件都必须是 ES Module（`.mjs` 或 `.js`；服务端直接动态 `import()`，不依赖 `package.json` 的 `type` 字段，浏览器原生 import）。
- 入口文件导出 `activate(ctx)` 即可：

  ```js
  export function activate(ctx) {
    // 注册接口/界面/监听器……
    return () => { /* 可选：返回清理函数；也可以返回 { dispose() {} } */ };
  }
  ```

  服务端也接受 `export default { activate }` 或 `export default function`；浏览器端只识别具名 `activate` 或 `export default { activate }`，**推荐统一用具名导出**。
- 入口可以是 `async function activate(ctx)`，宿主会 `await` 它完成：服务端完成后才对外提供接口与事件，浏览器端完成后才挂载界面槽位、参与命令搜索；不需要在入口里启动后台初始化任务，直接 `await` 即可。
- 返回的清理函数会在停用或重新加载时被 `await` 调用；即使不返回，宿主也会撤销通过 `ctx` 注册的接口、事件监听和界面槽位。插件自己创建的定时器、文件句柄、子进程、全局 DOM 监听器等仍需自行清理（返回清理函数，或使用下面客户端 `ctx.on` / `ctx.onState` 返回的取消订阅函数）。
- 清单里的 `server` / `client` / `styles` 路径必须是**插件文件夹内的相对路径**，不能是绝对路径，也不能用 `..` 跳出该文件夹。入口或样式文件不存在、文件无法解析、`activate` 抛错都会让插件进入「加载失败」状态并显示原因，不会影响其他插件和书章功能。

## 插件清单 plugin.json

```json
{
  "id": "inspiration-inbox",
  "name": "灵感收集箱",
  "version": "1.0.0",
  "tags": ["灵感素材", "写作效率"],
  "apiVersion": 2,
  "compat": { "minAppVersion": "0.2.0", "formatVersion": 2 },
  "description": "把随时想到的句子收进当前书的专属灵感箱。",
  "author": "翎官方示例",
  "defaultEnabled": true,
  "server": "server.mjs",
  "client": "client.js",
  "styles": ["client.css"],
  "settings": [
    {
      "key": "maxItems",
      "label": "每本书最多保留的灵感条数",
      "description": "只影响你自己的灵感收集箱；调低上限不会删除已有灵感。",
      "type": "number",
      "scope": "user",
      "default": 200,
      "min": 10,
      "max": 500,
      "step": 10
    }
  ]
}
```

| 字段 | 必需 | 说明 |
| --- | --- | --- |
| `id` | 是 | 小写字母、数字、连字符；以字母或数字开头；长度 1–49；全局唯一。同时决定接口前缀 `/api/ext/<id>/...` 和资源路径。 |
| `name` | 是 | 插件显示名（会去掉首尾空白；过长会截断）。 |
| `version` | 是 | 版本字符串，如 `0.1.0`。 |
| `tags` | 否，建议填写 | 由插件作者声明的功能标签数组，如 `["协作", "社交"]`，和 `description` 同级。宿主去除首尾空白、跳过空值、非字符串和含 ASCII 控制字符的条目，截取每项前 24 个 UTF-16 代码单元后去重，最终最多保留 8 项。 |

| `apiVersion` | 建议显式声明 | 插件使用的宿主插件 API 契约版本。当前翎 `0.2.0` 支持 `1`、`2`；新插件请写 `2`。为兼容旧插件，省略时按 `1` 处理；其他值或非整数会被判为不兼容，不会激活。 |
| `compat` | 建议显式声明 | 兼容范围：`{ "minAppVersion": "x.y.z", "formatVersion": 整数 }`。`minAppVersion` 是运行该插件所需的最低翎版本（严格三段语义版本，不支持范围符/预发布标签），省略为 `"0.0.0"`；`formatVersion` 是插件书稿格式版本，当前宿主仅支持 `2`，省略为 `2`。宿主版本过低、需要其他格式版本、字段类型错误或 `compat` 非对象均拒载。**兼容默认值只表示不拒绝旧插件，不会把未知格式或未声明的高版本能力自动升级。** |
| `description` | 否 | 在插件管理卡片里展示的说明（最长 400 字符）。 |
| `author` | 否 | 作者署名。 |
| `defaultEnabled` | 否 | 默认是否启用；省略时为 `true`。仅在书房尚无该插件的显式启停记录时作为宿主默认值；对受云端管理的插件，连接云端书房的客户端不得用此字段覆盖云端状态。 |
| `server` | 否 | 服务端入口相对路径；不存在时该插件没有服务端接口、存储和事件。 |
| `client` | 否 | 浏览器端入口相对路径；不存在时插件没有界面。 |
| `styles` | 否 | 浏览器端样式文件相对路径数组；插件启用且客户端入口加载时会作为 `<link>` 注入，停用时移除。建议所有选择器加自己的前缀（如 `.inbox-`），避免影响主界面。 |
| `editor` | 否 | 声明这是一个可替换的章节编辑器插件：`{ "type": "plain" \| "markdown" \| "rich", "label"?: "…", "description"?: "…" }`。`editor.type` 必填，`label` ≤30 字、`description` ≤120 字。它提供插件管理里的能力标记与描述，真正的创建函数仍在浏览器端 `activate` 中通过 `ctx.ui.addEditor()` 注册。 |
| `settings` | 否 | 声明式设置项数组（最多 40 项）。声明后「插件管理」会自动出现「插件设置」按钮，宿主按 schema 生成表单；插件用服务端 `ctx.settings.get(key, fallback)` 读取。字段：`key`（字母开头的字母/数字/下划线/连字符，≤40）、`label`、`description`、`type`（`text`/`textarea`/`number`/`boolean`/`select`）、`scope`（`user` 默认/`book`/`global`）、`default`、`placeholder`、`min`/`max`/`step`、`maxLength`、`options`（select 用）。 |

### 功能标签

作者直接在随包的 `plugin.json` 中填写标签，不需要服务器管理员再分类，宿主也不会从 `description` 推断。建议同用途复用同一名称，例如「写作效率」「协作」；不填则显示为「未分类」。新宿主的 `/api/plugins` 返回 `tags` 数组，兼容读取旧的单标签 `tag`；同时存在时，以 `tags` 数组为准。修改标签后，在扩展中心重新加载插件，再分别从「工具」与「插件管理」检查筛选和搜索结果。「工具」页列出已加载的工具面板、独立工作视图和主动登记到目录的命令。

校验细节：

- `plugin.json` 必须是合法 JSON 且顶层为对象；`id` 格式不对、缺少 `name`/`version`、`defaultEnabled` 不是布尔值、`styles` 不是数组、`editor.type` 不是 `plain`/`markdown`/`rich`、入口文件缺失、`id` 重复，或者 `apiVersion` / `compat` 不满足兼容性检查，都会记录错误（显示在插件管理里），该插件不会被激活。
- 启用/停用记录保存在当前数据目录的 `plugin-config.json`（`{ "version": 1, "enabled": { "<id>": true/false } }`）。**新增一个与已有插件同 id 的插件不会重置它的启用状态**；改 id 则会被当作新插件。
- 服务端插件数据在 `plugin-data/<id>.json`；即使插件被停用或从 `plugins/` 删除，这个数据文件也会保留，方便以后重新启用。
- 浏览器端 JS 入口的 URL 会带 `?v=<version>&load=<次数>&t=<时间戳>` 防缓存；`styles` 会去重后作为 `<link>` 注入文档，插件停用时移除。

### 宿主版本、插件 API 与书稿格式兼容

翎 `0.2.0` 提供如下可查询契约：

| 宿主常量 / 查询位置 | 当前值 | 含义 |
| --- | --- | --- |
| `APP_VERSION`（`src/compat.mjs`）、`/api/health` 的 `version` | `"0.2.0"` | 当前翎版本，用于比较 `compat.minAppVersion`。 |
| `PLUGIN_API_VERSIONS`、`/api/plugins` 响应的 `host.pluginApiVersions` | `[1, 2]` | 宿主能运行的插件清单 API；`apiVersion: 2` 是当前推荐值。 |
| `PLUGIN_FORMAT_VERSION`、`PLUGIN_FORMAT_VERSIONS`、`host.formatVersion` / `host.pluginFormatVersions` | `2` / `[2]` | 插件可声明并运行的书稿格式版本。 |
| `LIBRARY_VERSION`、`/api/health` 的 `libraryVersion`、`host.libraryVersion` | `2` | 应用自身磁盘书库格式；与本条插件格式是两套独立版本。 |
| `/api/plugins` 每项的 `apiVersion`、`compat`、`compatibility` | `{ "ok": true, "reasons": [] }` 表示兼容 | 用于诊断。不兼容时 `ok: false`，`reasons` 列出全部原因，`error` 为原因合并文本。 |

示例（放在 `plugin.json` 顶级）：

```json
{
  "apiVersion": 2,
  "compat": { "minAppVersion": "0.2.0", "formatVersion": 2 }
}
```

校验按以下顺序与边界执行：

- 缺省 `apiVersion` → `1`；缺省 `compat` / `minAppVersion` / `formatVersion` → 兼容旧插件的默认值（见上表字段）。
- `minAppVersion` 必须为 `x.y.z` 三段非负整数，按数值比较（`0.10.0 > 0.9.9`）；要求高于当前 host 版本拒载。不要把范围符、`v` 前缀或预发布后缀写进该字段。
- `apiVersion` 必须是受支持整数；`formatVersion` 必须是受支持的整数；声明错误一次列全，不加载部分能力。
- 校验发生在服务端发现/激活之前：不兼容插件仍保留清单与启用偏好供界面展示，但 `active: false`，服务端入口、路由、事件和客户端 JS（含编辑器 `addEditor`）都不运行；界面显示「不兼容」和原因。重新启用同一个不兼容插件不会绕过检查。
- 兼容检查不是安全沙箱。它防止版本不匹配的插件误载，不改变可信插件信任边界；也不要依赖旧 API 在将来的宿主版本中永久保留。
- 升级插件时先提升 `version`，必要时提升 `apiVersion` / `formatVersion` / `minAppVersion`，再用另一份临时数据目录验证加载和读写。若磁盘 `library.json` 的 `version` 高于宿主支持范围，应用会拒绝启动/打开而不是降级覆盖原件。

### 重新加载与缓存

- 「重新加载插件」会让服务端停用全部插件、重新扫描清单并重新激活已启用插件；随后浏览器端会重新加载已激活插件的界面入口、重挂顶栏按钮和状态栏组件、重绘打开的抽屉。
- 服务端入口与浏览器端入口的 URL 都带防缓存参数，因此**只改入口文件本身**通常点一次重新加载就能生效。
- 如果插件拆分了多个模块（`server.mjs` import `./lib/helper.mjs`，或 `client.js` import `./ui.mjs`），入口的查询参数不会自动传播给这些子模块的 import URL：Node 与浏览器可能继续使用缓存的子模块。遇到「改了子模块但重新加载没变化」时，重启翎服务（服务端子模块）并强制刷新页面 `Ctrl/Cmd + Shift + R`（浏览器端子模块）。模板与内置插件都把逻辑集中在单个入口文件里（番茄钟的计时状态机、界面与样式也分别只有 `server.mjs`、`client.js`、`client.css` 三个文件），方便直接热重载。

### 版本快照、回滚、卸载归档

- **快照只保存源码。** 宿主每次成功加载插件后会按包内容的 SHA-256 指纹保存一份源码快照（`plugin.json`、入口文件与清单 `files` 声明的文件），相同内容不会重复保存。每个插件常规保留最近 5 个版本；卸载归档所依赖的版本不计入淘汰。快照位于数据目录的 `plugin-history/`，**不包含** `plugin-data/` 里的插件数据，也不含书稿、协作状态或用户偏好。
- **回滚（仅管理员）。** 插件管理的「版本快照」会列出当前项与可回滚的旧项。回滚会先停用全部插件，用旧快照原子替换源码目录，再重新发现、激活并重载浏览器端贡献；目录替换失败时会恢复原目录并重载。旧的当前版本会留在快照列表中，因此可以再切回。**回滚不会覆盖书稿、协作状态或插件数据**；若正在编辑的章节使用的是该插件提供的编辑器，服务端保留正文，宿主会重新挂载编辑器，已落盘的正文继续可编辑。回滚后请核对 `plugin.json` 与旧源码是否仍兼容当前宿主。
- **卸载前自动留档（仅管理员）。** 「卸载插件…」要求当前源码快照存在，否则取消卸载；确认后停用全部插件、删除该插件的启用偏好并把源码目录移出 `plugins/`，但保留快照、`plugin-data/<id>/` 数据、各作用域插件设置、书稿中的插件内容块与用户偏好。卸载不是停用的替代品：只是想暂时关闭功能请用开关，想清理源码并以后可撤销才用卸载。
- **恢复归档（仅管理员）。** 「已卸载归档」显示卸载时间、快照版本与保留的数据文件数量，可按归档或历史版本恢复。恢复会重新写回插件目录、设为启用并重新加载；若目标插件目录已经存在会返回冲突且**不会覆盖现有文件**。恢复后插件数据与设置原样继续使用，但数据是否匹配恢复的旧版代码需要插件自行检查。
- **角色边界。** 普通成员可以浏览版本历史与归档信息，但回滚、卸载、恢复、启停和重载都只对管理员开放。源码回滚是管理操作，不是多租户下的任意代码上传入口；请只安装、保留可信插件。

## 浏览器端 API

`export function activate(ctx)` 收到的 `ctx` 是浏览器端上下文。它不是全局对象，只属于当前插件。停用/重新加载后，旧上下文失效，旧监听不会再生效。

### `ctx.plugin`

只读对象：`{ id, name, version }`。

### `ctx.ui`：界面扩展点

所有 `add*` 方法都会把定义追加到宿主并在下一次界面刷新时渲染，返回一个**取消注册的函数**。定义里的 `id` 只能使用字母、数字、下划线和连字符（`/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/`）；错误会在 `activate` 抛出并让插件界面加载失败。

#### 顶栏按钮：`addHeaderAction(definition)`

```js
ctx.ui.addHeaderAction({
  id: 'open-inbox',          // 必填
  label: '灵感箱',           // 必填，按钮文字
  icon: '✦',                 // 可选，显示在文字前的短图标（字符串，例如一个符号/emoji）
  title: '打开灵感收集箱',    // 可选，鼠标悬停提示；省略时用 label
  async onClick({ event, app, plugin }) {
    ctx.ui.openPanel('inbox');
  }
});
```

- 按钮渲染在顶栏主题按钮左侧；样式由宿主提供，带插件标记便于调试。
- `onClick` 可以是异步函数；抛错或 Promise reject 时宿主会弹出错误通知，并由 `console.error('[plugin:<id>] 操作失败：', error)` 记录。

#### 状态栏小组件：`addStatusItem(definition)`

```js
ctx.ui.addStatusItem({
  id: 'count',               // 必填
  render(root, { app, plugin }) {
    root.textContent = '灵感 0';
    return () => { /* 可选清理 */ };
  }
});
```

- `render` 在插件加载完成、界面挂载状态栏时调用一次，宿主提供一个属于这个插件的 `root` 容器（`.plugin-status-item`）。
- 之后需要更新显示时，由插件自己保存 `root` 引用并操作它（模板里保存为 `statusRoot`，收到保存/换书等事件后调用 `renderStatus()`）。重载插件后旧 `root` 会被替换，必须重新从 `render` 获取。
- `render` 可以返回清理函数；插件停用或重新挂载状态栏时会调用。
- 如果暂时没有可显示的内容（例如没有打开书），推荐把容器清空，不要保留占位文字。

#### 工具面板：`addPanel(definition)`

```js
ctx.ui.addPanel({
  id: 'inbox',               // 必填；同一插件内唯一
  title: '灵感收集箱',        // 必填，卡片标题
  description: '……',         // 可选，工具用途
  icon: 'spark',             // 可选；支持主界面内置图标名，未知值回退为 spark
  mount(root, { app, plugin }) {
    root.textContent = '面板内容';
    return () => { /* 可选清理：移除监听、取消定时器、置空闭包里的 DOM 引用 */ };
  }
});
```

- 面板在「扩展中心 → 工具」登记一个入口。`id` 会组合成面板键 `<插件 id>:<面板 id>`。
- 打开该工具时调用 `mount(root, info)`。返回目录、切换选项卡、关闭抽屉或撤下工具时执行清理。面板内容从当前 `root` 渲染，计时、播放等需要跨面板运行的状态应由插件自己管理。
- 返回清理函数，或 `{ dispose() {} }`。样式随插件加载；类名建议用插件自己的前缀。
- 支持的 `icon` 名称：`plus`、`book`、`edit`、`trash`、`more`、`chevron-up`、`chevron-down`、`chevron-right`、`focus`、`sun`、`moon`、`puzzle`、`command`、`menu`、`x`、`download`、`target`、`refresh`、`check`、`alert`、`pen`、`arrow-right`、`spark`。也可以用任意单字符图标名做顶栏按钮的 `icon`，那是纯文本内容。
- 面板回调里如果同步抛错，宿主会在卡片内显示「工具界面加载失败：…」，不影响其他工具。

#### 命令面板命令：`addCommand(definition)`

```js
ctx.ui.addCommand({
  id: 'open-inbox',          // 必填；同一插件内唯一
  title: '打开灵感收集箱',    // 必填，主标题，同时用于搜索
  hint: '把想到的句子收进当前书籍', // 可选，副标题
  keywords: ['灵感', '笔记'], // 可选，额外搜索关键词数组
  shortcut: 'Ctrl+Alt+K',     // 可选，建议的全局快捷键
  async run() {
    ctx.ui.openPanel('inbox');
  }
});
```

- 命令会出现在 `Ctrl/Cmd + K` 面板，并带「插件」标签；若有 `shortcut`，也显示在命令右侧。搜索匹配 `title`、`hint` 和 `keywords`（不区分大小写）。选回车后会先关闭命令面板，再调用 `run()`。
- 独立打开一个工具的命令可声明 `showInTools: true`，目录条目与命令面板共用 `run()`。可选的 `toolTitle` 用于缩短目录名称，`icon` 用于目录图标，`availableInTools(state)` 返回 `false` 时隐藏目录条目。已由 `addPanel()` 或 `addView()` 列入目录的同一工具可直接使用其现有条目。
- `run` 可以是异步函数；错误会被记录并弹出通知（模板内的操作自己处理错误，以便给出更准确的提示）。
- `shortcut` 是可选的默认组合键字符串，例如 `Ctrl+Alt+K`、`Ctrl+Shift+Alt+P`（修饰键用 `+` 连接；Mac 上 `Ctrl` 仍表示 Control，插件不需要自行处理平台键名）。用户可在「界面与快捷键 → 快捷键 → 扩展命令快捷键」按自己的偏好改绑，绑定按账号保存在 `pluginShortcuts`；按 Backspace/Delete 清除后该命令会显式禁用、不会回退到默认键，「恢复全部默认」才会清除个人覆盖。停用插件后旧热键立即失效，重新启用后恢复。
- 扩展命令只有在焦点不在输入框、文本域、下拉框、可编辑正文或编辑器内时才会触发，也没有在命令面板/弹窗打开时触发；内置工作台快捷键仍优先。因此请为默认值选择带修饰键、与其他插件不易冲突的组合，并允许用户改绑。

#### 左侧导航入口：`addSidebarItem(definition)`

```js
ctx.ui.addSidebarItem({
  id: 'open-notes',
  label: '叙事便签',         // 必填，最多 30 字
  title: '打开叙事便签',     // 可选，悬停提示
  icon: '签',                // 可选，最多 12 字符的短图标
  order: 20,                  // 可选，升序，默认 100
  onClick({ event, app, plugin }) {
    app.openInspectorPanel('story-note:note-panel');
  }
});
```

- 入口显示在左侧栏的「插件工具」分组，按 `order` 升序；没有注册入口时该分组不显示。
- 点击回调与顶栏按钮同样接收 `{ event, app, plugin }`，其中 `app` 是工作台受限门面。手机窄屏点击入口会先收起侧栏抽屉。停用/重载插件后立即移除导航项；`onClick` 不应缓存已卸载插件作用域里的 DOM。

#### 章节右侧面板：`addInspectorPanel(definition)`

```js
ctx.ui.addInspectorPanel({
  id: 'note-panel',
  title: '叙事便签',          // 必填，最多 40 字
  description: '记录场景临时灵感。', // 可选，最多 160 字
  icon: '签',                // 可选，最多 12 字符
  order: 20,                  // 可选，升序，默认 100
  mount(root, { app, plugin, close }) {
    const chapter = app.getActiveChapter();
    const input = document.createElement('textarea');
    input.placeholder = chapter ? `记录在《${chapter.title}》读到的细节` : '先打开一个章节';
    root.append(input);
    // app.events.on 返回取消订阅函数；清理时务必调用，避免面板关闭后仍持有旧 DOM。
    return app.events.on('state:changed', (state) => {
      input.disabled = !state.activeChapterId;
    });
  }
});
```

- 面板显示在章节编辑区右侧、与正文并排；在窄屏显示为覆盖在编辑区上的侧面板。它与现有大纲面板互斥：打开大纲会卸载当前插件面板，打开插件面板会收起大纲。
- `mount(root, { app, plugin, close })` 在打开时调用，`root` 只属于该插件；需要当前章节时调用 `app.getActiveChapter()` / `app.getState()`，宿主不会额外传入章节副本。`close()` 收起面板。
- 回调可返回清理函数（或带 `dispose()` 的对象）。收起、切换面板、打开大纲、插件停用/重载或贡献失效时会先调用清理；再次打开会重新 `mount`，不要依赖一次挂载永久有效。切换/保存/权限等事件可通过 `app.events.on(...)` 监听，并在清理函数中取消订阅。
- 通过 `app.insertText(...)` 等受限门面写正文，会遵循当前权限、版本与自动保存，不要直接修改宿主编辑器 DOM。`ctx.ui.addSidebarItem`、顶栏按钮或菜单的 `onClick` 中用 `app.openInspectorPanel('<插件 id>:<面板 id>')` 打开。

#### 顶栏「更多」菜单：`addMenuItem(definition)`

```js
ctx.ui.addMenuItem({
  id: 'note-from-selection',
  label: '记一条叙事便签',  // 必填，最多 30 字
  description: '把选中的细节收进便签面板。', // 可选，最多 100 字
  group: '叙事',            // 可选，分组标题，最多 20 字，默认「插件」
  icon: '签',               // 可选，最多 12 字符
  order: 20,                 // 可选，升序，默认 100
  onClick({ event, app, plugin }) {
    app.openInspectorPanel('story-note:note-panel');
  }
});
```

- 只要至少有一个已启用插件注册菜单项，顶栏就会出现「更多」按钮；菜单按 `group` 分组、组内和组间按 `order` 排序，每个动作显示 label、可选 description 与图标。点击执行后菜单关闭；`onClick` 可异步，抛错时宿主会弹出错误通知。可用点击外部或 Esc 关闭菜单。
- 同一插件的菜单 `id` 唯一；停用/重载后菜单项立即消失，若没有剩余项「更多」按钮也隐藏。

#### 可替换章节编辑器：`addEditor(definition)`

章节格式有三种：`plain`（纯文本）、`markdown`（Markdown）与 `rich`（富文本）。内置的三个编辑器也是普通插件：`editor-plaintext`、`editor-markdown`、`editor-richtext`。下面的最小示例与内置纯文本插件同构：

`plugins/my-plain-editor/plugin.json`：

```json
{
  "id": "my-plain-editor",
  "name": "我的纯文本编辑器",
  "version": "1.0.0",
  "defaultEnabled": true,
  "editor": { "type": "plain", "label": "纯文本", "description": "自定义纯文本编辑器" },
  "client": "client.js"
}
```

`plugins/my-plain-editor/client.js`（使用主程序公开的引擎包快速创建内置 CodeMirror/Yjs 运行时；也可以自行实现同契约的 `create`）：

```js
import { createEditorRuntime } from '/dist/editor-engines.js';

export function activate(ctx) {
  return ctx.ui.addEditor({
    id: 'plain',                 // 同一插件内唯一
    docType: 'plain',            // plain / markdown / rich
    label: '纯文本',              // 必填，≤30 字
    description: '纯文本写作',     // 可选，≤120 字
    create: (options) => createEditorRuntime({ ...options, engine: 'plain' })
  });
}
```

- `addEditor(definition)` 返回**取消注册函数**；插件停用、重载或清理时宿主也会自动撤销。同一 `docType` 存在多个已启用提供者时，按插件清单顺序采用第一个；停用后回退到下一个可用的同格式提供者，若没有则进入只读保护。
- 宿主调用 `create(options)`，其中 `options` 为 `{ chapter, mount, user, readOnly, onStatus, onSync, onPeers, onError, contributions }`：`mount` 是编辑器应挂载的容器；`contributions` 包含本插件可用的编辑器动作/菜单/命令/内容块注册集合与编辑器限制。返回值是编辑器运行时，必须提供 `type`、`flush()`、`insertText(text)`、`focus()`、`setEditable(bool)`、`destroy()`；可选 `toolbarSpec`、选区/快捷键/内容块等由运行时能力决定。`flush()` 应把尚未落盘的编辑提交给宿主的保存流程。
- **立即生效与数据保护**：启停编辑器插件后，若当前章节的可用提供者发生变化，宿主会保存并重新打开该章。对应格式没有已启用编辑器时，章节只读展示服务端保存的原稿，可导出（纯文本显示原文；Markdown 显示字面源文本；富文本净化后展示排版并可导出 HTML），禁用标题编辑与格式转换，不启动该章的可编辑 Provider，不写回、不降级覆盖；重新启用插件后恢复编辑。富文本还受偏好 `richEditorEnabled` 约束，为 `false` 时即使插件已启用也只读保护。
- `/dist/editor-engines.js` 是随主程序构建的内置引擎包（CodeMirror、Tiptap、Yjs 等约 2.1 MB），动态加载不会拖慢首屏，也方便同一构建产物独立更新；它不是稳定性高于其他公开接口的第三方 SDK 契约。若升级改变导出签名，需要同步内置编辑器插件。插件作者若完全自备引擎，可不依赖它，只要满足 `create(options)` 与运行时契约即可。

#### 章节编辑器工具栏：`addEditorAction(definition)`

```js
ctx.ui.addEditorAction({
  id: 'open-inbox',
  label: '收灵感',              // 必填，按钮文字（≤24 字）
  title: '打开灵感收集箱',       // 可选，悬停提示
  docTypes: ['plain', 'markdown', 'rich'], // 可选，仅在指定章节格式显示；默认三种都显示
  allowReadOnly: true,          // 可选，默认 false；只读成员点击时是否启用
  async run({ event, app, plugin }) {
    ctx.ui.openPanel('inbox');
  }
});
```

- 按钮出现在章节编辑器的格式工具栏末尾，和内置按钮并排；纯文本、Markdown 与富文本切换后仍然存在。`id` 规则同其他扩展点；`run` 必须是函数，抛错或 reject 时宿主给出错误通知并记录日志。
- `run` 不只可以打开面板，也可以用收到的 `app.getActiveChapter()` 读取当前章节、用 `app.insertText()` / `app.saveCurrent()` 操作正文。只读成员默认看不到可用按钮；确实只做查看的入口可以设置 `allowReadOnly: true`。
- 插件停用、重载或返回的取消注册函数被调用后，按钮会在下一次工具栏刷新时移除。

#### 选中浮条：`addEditorMenu(definition)`

```js
ctx.ui.addEditorMenu({
  id: 'view-selection',
  label: '查看选字',            // 必填，≤20 字
  title: '读取当前选中的文字',   // 可选，≤100 字
  docTypes: ['plain', 'markdown', 'rich'], // 可选，默认三种都显示
  allowReadOnly: true,          // 可选；只读成员的查看类动作设为 true
  async run({ text, docType, editor, app, plugin }) {
    ctx.ui.openPanel('inbox');
    ctx.log('选中的文字', text);
  }
});
```

- 用户划选非空文字后，宿主在内置格式条后追加插件动作；`text` 是选中文本，`docType` 为 `plain`、`markdown` 或 `rich`。默认只对可写章节启用；只读成员只显示 `allowReadOnly: true` 的动作，此时应只读取、不要修改正文。纯文本章节同样提供选中文字与编辑器操作门面；`insertBlock` 仍然仅支持富文本。
- `run` 的参数包含 `text`（当前选中文本）、`docType`、`app`、`plugin` 与受限的 `editor` 门面：`insertText(text)`、`replaceSelection(text)`、`runCommand(name, value?)`、`insertBlock(blockId, values?)`（仅富文本，`blockId` 为本插件 `addEditorBlock` 的 id，`values` 可含 `title/body`）。不要假设能直接访问 CodeMirror 或 Tiptap 实例。`run` 可同步或 async，抛错由宿主通知且不影响正文。
- 传 `docTypes` 时必须是非空数组，只允许 `'plain'` / `'markdown'` / `'rich'`；`label` 会被转义为纯文本，不接受 HTML。

#### 斜杠命令：`addEditorCommand(definition)`

```js
ctx.ui.addEditorCommand({
  id: 'signature',
  label: '插入落款',            // 必填，≤30 字
  description: '在光标处落下一行签名', // 可选，≤80 字
  glyph: '签',                  // 可选，≤6 字
  keywords: ['署名', '签名'],    // 可选，额外过滤词
  docTypes: ['plain', 'markdown', 'rich'], // 可选，默认三种都显示
  async run({ docType, editor }) {
    editor.insertText('\n—— 雨夜归航');
  }
});
```

- 注册项会出现在三种编辑器行首 `/` 菜单的“插件”分组，支持按 `label/description/keywords` 过滤、上下键选择、Enter/Tab 或点击确认、Esc 关闭。确认时宿主先删除 `/查询` 文本，再调用 `run`。
- `run({ docType, editor, app, plugin })` 可像内置项一样插入文本或内容块；插件命令目前按普通斜杠命令处理（可写章节可用）。错误隔离到宿主通知，不阻塞内置块命令。

#### 富文本自定义内容块：`addEditorBlock(definition)`

```js
ctx.ui.addEditorBlock({
  id: 'quote-card',
  label: '摘句卡',              // 必填，≤30 字；同时用作斜杠菜单名与默认模板标题
  description: '把喜欢的句子放进一张可编辑的卡片', // 可选，≤80 字
  glyph: '摘',                  // 可选，≤6 字
  template: { title: '摘句卡', body: '在这里写下摘录…' }, // 可选；title ≤120 字，body ≤2000 字
  render(root, { attrs, update, remove, app, plugin, editor }) {
    // 可选：不注册则用应用内置的标题/正文卡片节点视图。
    // 自定义时用 DOM API 填充 root；标题、正文来自 attrs.title / attrs.body。
  }
});
```

- 注册项只出现在**富文本**编辑器的斜杠菜单；确认 `/` 命令后插入 atom 内容块节点。默认卡片包含标题与正文；`attrs` 为 `{ pluginId, blockId, title, body }`，通过 `update({ title, body })` 更新或 `remove()` 删除，修改随 Yjs 保存并产生历史版本。`render` 必须用安全 DOM 操作（默认按纯文本处理用户内容），不要直接 `innerHTML` 注入不可信内容。
- 块以 `data-ling-plugin-block="${pluginId}:${blockId}"` 及 `data-title` / `data-body` 持久化。插件停用、重载后定义缺失时，节点仍保留在 Yjs 中并显示只读回退说明；**不要自动改成纯文本回写**。应用已保证服务端 canonical 文本、HTML、Markdown、历史与导出保留标题/正文，重新启用原插件后自动恢复自定义显示与编辑能力。旧内容的 `pluginId/blockId` 必须保持稳定。

#### 完整自定义设置页：`addSettingsPage(definition)`

```js
ctx.ui.addSettingsPage({
  id: 'main',                    // 必填；同一插件只取第一个注册的设置页
  title: '灵感箱设置',            // 可选
  render(root, { plugin, app, pluginHost }) {
    // 用 DOM API 或自己负责转义的 HTML 绘制到 root
    // root 已是 .plugin-settings-body；宿主在模态框中显示
  }
});
```

- 用户点「插件管理 → 插件设置」时，宿主优先使用 `addSettingsPage` 注册的第一个页；没有自定义页时才走旧式 `renderSettings(root, …)`，最后才自动生成声明式 `settings` 表单。因此声明了 `settings` schema 的插件仍可改用完全自定义的设置界面。
- `plugin` 是当前最新插件信息，`app` 是工作台能力门面；宿主负责绘制模态框标题与关闭按钮，设置保存/校验由插件页自己调用 `ctx.api` 或 `pluginHost` 完成。模板灵感收集箱使用声明式 schema；可在调试用临时插件里验证自定义页与旧式回退。

#### 完整主题包：`addTheme(definition)`

```js
ctx.ui.addTheme({
  id: 'amber-study',                 // 必填，同一插件内唯一
  name: '琥珀夜读',                   // 必填，1–40 字符
  description: '暖琥珀色强调的深夜书房', // 可选，≤200 字符
  mode: 'dark',                      // 可选：'light' 或 'dark'，默认 'light'
  tokens: {                          // 必填，至少一个；键为下方支持列表，值为 1–120 字符的颜色或字体值
    accent: '#c7834c', accentStrong: '#d99561', accentSoft: 'rgba(199,131,76,.16)',
    bg: '#191411', bg2: '#1c1814', surface: '#221b16', surface2: '#2a211a',
    paper: '#261e18', text: '#eadfce', textSoft: '#c8b9a5', muted: '#a69683',
    border: '#413328', borderStrong: '#5a4737', sidebar: '#110e0b', sidebarText: '#efe3d1',
    sidebarMuted: '#ae9b84', editorColor: '#eadfce', editorBg: '#261e18'
  }
});
```

- 支持的 `tokens` 键：`bg`、`bg2`、`surface`、`surface2`、`paper`、`text`、`textSoft`、`muted`、`faint`、`border`、`borderStrong`、`sidebar`、`sidebar2`、`sidebarText`、`sidebarMuted`、`accent`、`accentStrong`、`accentSoft`、`gold`、`success`、`successSoft`、`danger`、`dangerSoft`、`warning`、`warningSoft`、`editorColor`、`editorBg`、`seal`。含 `; { } < > \\` 或 `url(...)` 的值会被宿主拒绝；整个插件注册失败时请检查控制台的插件激活错误。
- 已启用插件注册的主题会出现在「界面与快捷键 → 外观 → 主题」中（内置主题之后），带标题提示和对应 `mode` 的明暗标签；用户点选后保存到自己的账号偏好 `pluginTheme`。顶栏主题按钮也会循环内置主题和可用插件主题。
- 应用主题时，主题 token 映射到根元素的 CSS 自定义属性；用户显式设置的外观项（强调色、背景、纸面、文字、字体、字号、行距、圆角、编辑宽度等）仍会覆盖对应变量。插件主题只对选择它的用户生效。
- 宿主记住进入插件主题前的内置主题（`themeFallback`）。插件被停用、卸载、重载失败或其客户端入口异常时，宿主清除失效主题并自动回退到该内置主题；重新启用不会自动改回插件主题，需要用户再次选择。

#### 布局方案：`addLayout(definition)`

```js
ctx.ui.addLayout({
  id: 'night-reading',               // 必填，同一插件内唯一
  name: '夜航夜读',                   // 必填，1–40 字符
  description: '深色低眩光、大字号与左侧扩展面板', // 可选，≤200 字符
  icon: '夜',                        // 可选，≤12 字符，用于卡片预览
  order: 10,                        // 可选，数字，默认 100，按值升序展示
  preferences: {                    // 必填，至少一项；只接受下面的布局白名单
    accent: '#c46e42', bg: '#181613', surface: '#211d18', paper: '#25201b', text: '#ece2d2',
    fontFamily: 'Georgia, "Noto Serif SC", serif',
    fontSize: 22, lineHeight: 2.05, radius: 8,
    editorWidth: 760, sidebarWidth: 270, sidebarCollapsed: true, panelPosition: 'left',
    topbarOrder: ['theme-btn', 'plugin-header-actions', 'extensions-btn'],
    topbarHidden: ['admin-btn', 'trash-btn'],
    toolbarOrder: ['bold', 'highlight', 'redo'],
    toolbarHidden: ['table'],
    statusOrder: ['chapter', 'saved', 'sync', 'plugins', 'book', 'palette'],
    statusHidden: ['saved', 'plugins']
  }
});
```

- 返回值是注销函数，重复调用无副作用；`getLayouts()` 返回按 `order` 升序的副本，每个条目另带 `key`（`<插件 id>:<布局 id>`）、`pluginId` 与 `pluginName`。非法声明会抛错且不会留下半注册条目。宿主总览中当前由 `addTheme()`、`addView()`、`addSidebarItem()`、`addInspectorPanel()`、`addMenuItem()`、`addCommand()`、`addEditor*()`、`addSettingsPage()` 与 `addLayout()` 提供界面贡献。
- `preferences` 只允许以下字段，任何未知键（例如 `customCss`、`shortcuts`、`savedLayouts`、`theme`、`pluginLayout`、`content`）都会抛错：

  | 分类 | 字段 | 规则 |
  | --- | --- | --- |
  | 颜色 | `accent`、`bg`、`surface`、`paper`、`text` | 字符串，trim 后 ≤64 字符；拒绝 `; { } < > \`、控制字符及 `url(...)` |
  | 字体 | `fontFamily` | 字符串，≤160 字符，允许字体列表中的逗号与引号；额外拒绝 `@import`、`url(...)` 及上述危险字符 |
  | 数值 | `fontSize` / `radius` / `editorWidth` / `sidebarWidth` | 分别是 13–32 / 0–28 / 560–1200 / 230–400 的整数 |
  | 数值 | `lineHeight` | 1.3–2.8 之间的有限数字（可为小数） |
  | 选项 | `sidebarCollapsed` | 布尔值 |
  | 选项 | `panelPosition` | `'right'`、`'left'` 或 `'bottom'` |
  | 列表 | `topbarOrder`、`topbarHidden`、`toolbarOrder`、`toolbarHidden`、`statusOrder`、`statusHidden` | 最多 64 项的非空字符串数组；每项 trim 后 1–80 字符、不含控制字符，重复项去重并保留首次出现的顺序。栏位键沿用现有界面键名；未设置顺序时 `.mergePreferences()` 使用应用默认值 |

- 栏位键参考：顶栏为 `plugin-header-actions/search-btn/outline-btn/members-btn/trash-btn/admin-btn/theme-btn/layout-btn/focus-btn/extensions-btn`；状态栏为 `book/chapter/plugins/sync/saved/palette`（分别为全书字数、本章字数、插件状态、同步状态、保存时间、命令入口）。未提供的键由宿主按默认顺序补齐，因此插件无需硬编码整个界面；用户仍可在偏好中用鼠标拖动排序、上下移或隐藏，保存时会去重并补齐缺失的已知键，旧偏好迁移无需手工操作。
- 布局方案出现在「界面与快捷键 → 布局与主题 → 扩展布局方案」，显示预览、归属插件、字号/抽屉/精简栏位等标签；也可在 `Ctrl+K` 命令面板搜索「套用扩展布局：名称」应用。套用会立即写入用户偏好并保存到账号，不需要点偏好弹窗的保存。弹窗中点击方案先修改当前草稿，点「保存并应用」后才生效；在保存前继续改动任意外观或布局控件会退出该布局的自动回退跟踪。
- 宿主记录两个用户偏好：`pluginLayout`（当前 `<插件 id>:<布局 id>` 键）与 `pluginLayoutBase`（首次套用前从 `PLUGIN_LAYOUT_FIELDS` 取得的原布局）。连续套用不同插件方案时总是从原基准重算，不会在上个方案的字符/颜色/宽度等结果上叠加。它不修改主题、`pluginTheme`、自定义 CSS、快捷键、欢迎页文案、自动保存等待或「我的主题方案」；从主题方案保存的快照也会剔除这两个跟踪字段，套用已有个人主题方案则退出插件布局跟踪。
- 用户通过外观控件或手动收起/展开侧栏直接修改布局字段后，宿主立即退出该插件布局的自动回退跟踪，保留手动调整的值；此时停用插件不会覆盖这些值。若想回到原布局，可在布局页点「退出扩展布局」。
- 插件停用、卸载、重载后不再提供该 `key`，或应用恢复偏好时找不到该布局，宿主会把布局相关字段恢复到 `pluginLayoutBase` 并清除跟踪；自定义 CSS、快捷键、已保存方案等保持不变。重新启用插件**不会**自动重新套用，需要用户再次选择。
- 对插件作者而言，布局只是受校验的数据，不接收 HTML、脚本、CSS 或函数；请不要在插件布局里尝试修改书稿/侧栏结构/快捷键，这些属于其他贡献点或用户个人设置。`addLayout` 不等于完整换肤或任意 DOM 修改，需要完整配色包请使用 `addTheme`，需要独立工作台请使用 `addView`。

#### 独立工作视图：`addView(definition)`

```js
ctx.ui.addView({
  id: 'story-board',                 // 必填，同一插件内唯一
  title: '故事地图',                  // 必填，1–60 字符
  description: '在独立工作台整理场景和人物', // 可选，≤240 字符
  icon: 'map',                       // 可选短图标；优先显示内置图标，未知名称回退为 ◇
  html: `<style>…</style><main>…</main><script>…</script>` // 与 src 二选一
  // 或 src: '/plugin-assets/<你的插件 id>/view.html'
});
```

- `html` 是完整的独立 HTML 文档（1–300000 字符），通过 iframe `srcdoc` 加载；`src` 只能指向本站 `/plugin-assets/<本插件 id>/...` 下的文件，不能是外部地址。两者必须且只能提供一个。
- 注册成功后，左侧栏书架上方出现「插件工作台」导航（`plugin-nav-item`，键为 `<插件 id>:<视图 id>`）。点击后保存当前章节、收起抽屉，主区域切换为独立工作视图并隐藏写作欢迎页/编辑器；顶部「← 返回写作」或视图内发送 `ling:close` 回到之前的写作页面（不会自动重新打开章节，用户可点击书章继续）。
- iframe 的 `sandbox` 固定为 `allow-scripts allow-forms allow-downloads allow-modals allow-popups`（**故意不含 `allow-same-origin` 与 top-navigation**）。所以视图不能读主页面的 DOM、LocalStorage、Cookie、登录状态，也不能直接 `fetch('/api/...')` 携带同源凭证；需要业务数据时，插件应通过 `ctx.api` 在宿主侧（`client.js`）取数再投递给视图，或把展示功能完全放在视图内。不要依赖 `localStorage` 在沙箱内的持久性。
- 宿主 → iframe（`window.postMessage`，`*`，只读 UI 信息）：`{ type:'ling:init', pluginId, language, theme:{ mode, accent } }` 在 iframe load 后与收到就绪信号后发送；主题/外观偏好变化时发送 `{ type:'ling:theme', theme:{ mode, accent } }`。
- iframe → 宿主（同样 `postMessage`，宿主只接受消息源是当前可见视图 iframe、且当前确实存在该视图的 `event.source`）：`{ type:'ling:ready' }` 请宿主重发主题初始化；`{ type:'ling:notify', message, kind?:'info'|'error' }` 弹出底部提示（message trim 后最多 300 字符，约 3.2 秒）；`{ type:'ling:open-chapter', bookId, chapterId }` 请求宿主打开某章（经过正常权限与 API 校验）；`{ type:'ling:open-settings' }` 打开提供该视图的插件设置；`{ type:'ling:close' }` 返回写作；`{ type:'ling:resize', height }` 在 180–3000 之间调整 iframe 高度。其他来源、未知消息与非法字段会被忽略。
- 一个视图默认占据整个主工作区；移动端会收起侧栏，视图头部保留返回写作按钮。插件停用、卸载或重载后，打开的失效视图自动关闭并回到欢迎页/编辑器；旧 iframe 的消息不再被接受。

#### 面板开关：`openPanel(panelId)` / `closePanel()`

```js
ctx.ui.openPanel('inbox'); // 传面板 id（不是 "pluginId:panelId"）
ctx.ui.closePanel();
```

- `openPanel` 等价于 `app.openExtensions('tools', '<本插件 id>:<panelId>')`，直接打开对应工具详情。若该 id 不存在，则打开工具目录。
- `closePanel` 关闭整个扩展抽屉并恢复焦点（如果是从抽屉打开的）。
- 工具抽屉不是 `addPanel` 专属的：`openExtensions('plugins')` 可以打开插件管理页，但插件通常不需要这么做。

### `ctx.on(event, handler)` 与 `ctx.onState(handler)`

```js
const off = ctx.on('chapter:saved', ({ chapter, delta }) => {
  console.log(chapter.id, delta.words);
});
ctx.onState((state) => {
  // 任何界面状态变化时都会调用；注意编辑时输入、保存状态等变化很频繁！
});
```

- `ctx.on` 订阅**浏览器端界面事件**（见下表），用冒号分隔；返回取消订阅函数。插件停用或重载时宿主会自动取消该插件全部 `ctx.on`/`ctx.onState` 订阅，不必手动逐个调用，但在 `activate` 内提前取消也可以。
- `ctx.onState(handler)` 是 `ctx.on('state:changed', handler)` 的简写，每次宿主广播状态后调用，适合在换书、保存、专注模式切换时刷新自己的组件。**不要在 `onState` 里无条件重建面板或清空输入框**：编辑正文时它会被高频调用。模板仅在 `activeBookId` 变化时才请求/重绘，同一本书内只更新状态栏。
- 事件处理函数里抛错不会影响主流程，但控制台会出现错误；建议在可能失败的操作里自行 `try/catch` 并用 `ctx.app.notify` 给用户可理解的提示。

### `ctx.api`：调用插件自己的服务端接口

```js
ctx.api.get(path, options?)        // → Promise<数据 | null>
ctx.api.post(path, body?, options?)
ctx.api.put(path, body?, options?)
ctx.api.patch(path, body?, options?)
ctx.api.delete(path, options?)
```

- `path` 必须以 `/` 开头，是相对插件接口根路径的路径。例如 `ctx.api.get('/items?bookId=xxx')` 实际请求 `GET /api/ext/<插件 id>/items?bookId=xxx`。
- `options.query` 可以传对象或查询字符串，会自动拼到 URL 上：

  ```js
  await ctx.api.get('/items', { query: { bookId } });
  // 等价于 /items?bookId=...
  ```

- 请求和响应默认都是 JSON；服务端处理器返回的对象自动序列化。响应体为空（如 204）时返回 `null`。
- 非 2xx 响应、网络错误会抛出异常，异常对象至少有 `message`（服务端 `error.message` 或网络提示）、`status`（HTTP 状态码，网络错误为 0）、`code`；校验错误可能带 `details`。插件界面在自己的 `try/catch` 中展示错误。
- 这些接口只有该插件处于启用且成功激活时才能访问（否则是 404）。

### `ctx.library`

只读的书稿读取快捷封装，直接访问主程序 API：

- `await ctx.library.getLibrary()` → `{ books: Book[] }`；每本书包含 `id/title/author/description/createdAt/updatedAt/rev/chapterIds/chapterCount/chapters?` 等目录信息，**不含章节正文**（具体字段以实际返回为准）。
- `await ctx.library.getChapter(chapterId)` → `{ chapter }`；`chapter` 包含 `id/bookId/title/content/createdAt/updatedAt/rev` 等。
- 读取到的书稿是当时的数据快照，建议只读使用；修改书稿请使用 `ctx.app.getActiveChapter()` / 界面操作，避免绕过版本控制。

### `ctx.app`：工作台能力

| 方法 | 作用 |
| --- | --- |
| `getState()` | 返回当前界面状态快照，见下方字段。 |
| `getActiveChapter()` | 返回当前正在编辑的章节（含 `title`、`content`、`wordCount` 以及 `id/bookId/createdAt/updatedAt/rev`）；没有打开章节时返回 `null`。取到的是未保存修改也算在内的当前值，不代表已保存。 |
| `saveCurrent()` | 请求立即保存当前章节；成功返回 `true`，失败（例如版本冲突）返回 `false`。导出类插件应先 `await ctx.app.saveCurrent()`，再读取书稿。 |
| `insertText(text, options?)` | 在当前光标/选区插入文本（`\r\n` 会规范为 `\n`）；`options.replaceSelection: true` 时替换选中的内容。会像用户输入一样标脏并触发自动保存。没有打开章节时返回 `false`。 |
| `notify(message, options?)` | 弹出一条底部提示。`options.type` 可为 `'error'` 或省略（普通提示）；`options.duration` 为毫秒（最小 1200；默认错误约 4800、普通约 2600）。最多同时保留 4 条，新的会顶掉最旧的。 |
| `openExtensions(tab?, panelKey?)` | 打开扩展抽屉；`tab` 为 `'tools'` 或 `'plugins'`；`panelKey` 为完整面板键 `<插件 id>:<面板 id>`。通常直接用 `ctx.ui.openPanel`。 |
| `closeExtensions()` | 关闭扩展抽屉。 |
| `showCommandPalette()` | 打开命令面板。 |
| `openSettings()` / `getPreferences()` | 打开本插件的设置入口 / 读取当前用户界面偏好快照；设置优先交给插件完整页，否则交给 schema 表单。 |
| `openPluginView(key)` / `closePluginView()` | 切换/关闭插件工作视图；`key` 是 `<插件 id>:<视图 id>`，一般由用户点击导航或视图内 `ling:close`，插件通常无需手动调用。 |
| `reloadPlugins()` | 让服务端重新扫描并激活插件，再刷新当前页面的客户端贡献点与视图；主要用于设置保存后使改动立即生效。 |

`getState()` 的字段（当前 v0.2）：

```js
{
  userId, user, authMode,          // 当前账号（无密码哈希）、'multi' | 'local'
  books,                           // 书架目录快照
  activeBookId, activeBookTitle, activeBookWordCount, activeChapterCount,
  activeChapterId, activeChapterTitle, activeChapterDocType, activeChapterWordCount,
  activeBook,                      // 当前书的完整目录对象或 undefined
  access,                          // 当前章节权限 { canEdit, canManage, role, ... } 或 null
  drawerOpen, drawerTab, focusMode, sidebarOpen, outlineOpen,
  editorMode, richEditorEnabled,   // 当前编辑器引擎或 *-readonly 回退；旧富文本偏好
  plugins,                         // 插件列表（含 enabled / active / 错误状态）
  theme, pluginTheme, activePluginView, activeInspectorKey, language
}
```

没有打开书/章节时对应 id 为 `null`、标题为空字符串。需要当前正文的插件用 `getActiveChapter()`，它包含尚未保存的本地修改；`state` 事件里的值只是快照。保存状态、在线成员等仍通过 `ctx.on('state:changed')`、`chapter:saved` 或服务端 `ctx.on` 的对应核心事件获取。

### `ctx.log(...)`

带 `[plugin:<id>]` 前缀的 `console.info`，便于在浏览器控制台按插件筛选日志。

### 浏览器端事件一览

| 事件名 | 触发时机 | 载荷（对象） |
| --- | --- | --- |
| `state:changed` | 输入、保存状态变化、换书/换章、主题/专注/抽屉变化、插件重载后等 | `getState()` 的返回值 |
| `book:opened` | 打开一本书、关闭当前书回到空状态、或初始化恢复上次书 | `{ bookId, chapterId }`（无书时 `bookId` 为 `null`） |
| `chapter:opened` | 成功打开一章（含新建后进入、删除后接管下一章等路径） | `{ bookId, chapterId, chapter }`，`chapter` 是进入时的值 |
| `chapter:saved` | 当前章节保存成功（自动/手动） | `{ chapter, book, delta: { words, characters }, previous: { title, wordCount } }` |
| `chapter:reloaded` | 冲突后选择「载入最新版本」并成功替换当前编辑内容 | `{ bookId, chapterId, chapter }` |
| `chapter:deleted` | 用户确认删除章节且服务端删除成功、界面已同步 | `{ bookId, chapterId, title }` |
| `book:deleted` | 用户确认删除书籍且服务端删除成功、界面已同步 | `{ bookId, title, chapterCount }` |
| `library:changed` | 书架目录数据刷新（新建/删除/更新书、新建/排序/删除章节后等） | `{ books }`（目录信息，不含正文） |
| `focus:changed` | 进入或退出专注模式 | `{ focusMode }` |

注意：这些**不是**服务端核心事件。浏览器端事件用冒号（如 `chapter:saved`），服务端核心事件用点号（如 `chapter.saved`）；两边上下文、载荷和用途不同，别混用。例如服务端要统计保存字数，应监听 `chapter.saved`（服务端 `ctx.on`），而界面状态栏更新监听浏览器端 `chapter:saved`。浏览器端目前没有跨插件事件总线。

## 服务端 API

`server.mjs` 里 `export function activate(ctx)` 收到服务端上下文。服务端上下文只属于该插件的运行实例；停用或重载时宿主会移除它的路由与事件监听，并调用返回的清理函数。

### `ctx.plugin`

只读清单对象：`{ id, name, version, description, author, defaultEnabled }`。

### `ctx.route(method, path, handler)`

```js
ctx.route('POST', '/items', async ({ body, res, storage }) => {
  if (!body || !body.text) {
    res.statusCode = 400;
    return { error: { code: 'VALIDATION_ERROR', message: '写点什么再收进来吧。' } };
  }
  const item = { id: crypto.randomUUID(), text: body.text };
  storage.update('inbox', (list) => [item, ...(Array.isArray(list) ? list : [])], []);
  res.statusCode = 201;
  return { item };
});
```

- `method` 支持 `GET`、`POST`、`PUT`、`PATCH`、`DELETE`（大小写不敏感）。`path` 必须以 `/` 开头，不能包含 `?` 或 `#`；可以带参数段 `:name`（如 `/items/:bookId/:itemId`），参数值通过 `params` 传入。末尾多余的 `/` 会被忽略。
- 同一插件内 `method + path` 重复注册会在 `activate` 阶段抛错。
- 路由最终挂载在 `/api/ext/<插件 id><path>` 下；浏览器端插件可以直接用 `ctx.api`。其他本机脚本也可以调用这些接口，但默认服务只监听本机，并且主程序对带 `Origin` 的写请求做同源校验。
- `handler` 接收一个对象：`{ req, res, params, query, body, core, storage, plugin }`。
  - `req` / `res`：Node 原生 `IncomingMessage` / `ServerResponse`，需要自定义响应时可自行操作（返回 `undefined` 且 `res` 已结束时宿主不再写响应）。
  - `params`：路径参数（已做 URL 解码）；`query`：查询参数字典（重复键取最后一个）；`body`：已解析的 JSON 请求体（无请求体时为 `{}`；不支持的表单或过大的请求体由主程序拒绝）。
  - `core`：核心业务方法，见下方「直接调用核心」；`storage`：与本插件上下文同一个存储；`plugin`：公开的插件信息（含 `capabilities`）。
  - `actor`：宿主鉴权得到的当前账号；不要用请求体里传来的账号替代它。
- **返回值**：
  - 返回普通对象/数组：宿主自动 JSON 响应，状态码取 `res.statusCode`（默认 200）。
  - 返回 `undefined` 且没有自己写 `res`：宿主发 204 空响应。
  - 想返回 400/404 等错误：像内置每日目标插件一样设置 `res.statusCode` 并返回 `{ error: { code, message } }`，客户端 `ctx.api` 会据此抛出带 `status/code/message` 的异常。
  - 直接 `res.end(...)`：自行负责完整响应。
- `handler` 抛出的异常会被主程序转换为 500 JSON 错误并记录到终端；响应已经发出后不能再改状态码。

好友这类跨账号插件可在清单中声明 `"accountSocial": true`。在支持此字段的宿主中，路由上下文额外提供 `sessionId`、`sharedStorage`（同一插件的跨账号存储，接口同 `storage`）及 `accounts`。`accounts` 在本地单人模式为 `null`；多账号模式提供 `findByUsername(username)`、`findById(id)`（只返回 `{ id, username, displayName }` 或 `null`）、`isSessionActive(userId, sessionId)` 和 `getBookTitle(userId, bookId)`（只返回该账号有权查看的未删除书名）。这是可信服务端插件的能力：插件自己负责核验跨账号读写权限，不要把会话 ID 或完整的共享存储暴露给客户端。

展示作者授权的书稿与 `accountSocial` 是两项不同能力。声明 `"manuscriptAccess": true` 后，在支持的宿主上通过自己的路由处理器获取 `manuscripts`；参见[书稿插件授权与读取 API](BOOK_PLUGIN_ACCESS.md)。

### `ctx.storage`：插件自己的持久化

```js
ctx.storage.get(key, fallback = null)       // 读取并返回克隆；不存在时返回 fallback 的克隆
ctx.storage.set(key, value)                 // 写入（JSON 可序列化的值）；value 为 undefined 时删除该键
ctx.storage.update(key, (current) => next, fallback = null) // 读取→转换→写入，返回写入后的值
```

- `key` 必须是 1–120 个字符的非空字符串，推荐只用简单标识（如 `'goal'`、`'inbox'`）。
- 默认数据是一个对象；`storage.get('missing', {})` 返回 `{}`。写入会在 `data/plugin-data/<插件 id>.json` 原子落盘（先写临时文件再重命名），进程重启后仍在。按作用域的设置可能保存到 `plugin-data/<插件 id>/`；插件源码的快照与卸载归档同样不会修改这里的数据（见[版本快照、回滚、卸载归档](#版本快照回滚卸载归档)）。
- 读取返回的总是克隆值：修改 `get()` 得到的对象不会自动落盘，需要再 `set`/`update`；`update` 回调里直接修改 `current` 并返回它或返回新对象都可以。
- 插件存储没有命名空间隔离的嵌套限制，但同一个 id 共用一个文件；避免存超大文件、函数、循环引用等 JSON 无法表示的值。
- 模板和每日目标示例都采用「单键聚合」：一个 `inbox` 对象按键为书籍 id 分组，一个 `days` 对象按日期记录。数据量大时可自行分键。
- 如果插件数据文件被手动改坏（无法解析），插件激活会失败并在界面显示错误；修复或删除该数据文件后到插件管理点「重新加载插件」即可恢复。

### `ctx.settings`：读取声明式设置

服务端插件在清单 `settings` 中声明设置项后，宿主负责保存与生成表单，插件只读：

```js
const limit = Number(ctx.settings.get('maxItems', 200));
const all = ctx.settings.all(); // { maxItems: 10, ... }，已合并默认值
```

- `get(key, fallback = null)` 返回当前请求所属用户/书籍作用域下保存的值；该键未保存过时取清单里的 `default`，键不在 schema 里时返回 `fallback`。`all()` 返回当前可见的全部设置键值。**没有 `set` 方法**：写入只发生在用户在插件设置里保存时。
- `scope: 'user'` 的设置按成员隔离；`scope: 'book'` 的设置按书籍共享，需要请求携带书籍上下文（灵感箱的 `/items` 接口使用 `bookId`）；`scope: 'global'` 的设置全站共享，只有管理员能修改。保存后会重新激活该插件，下一次请求即读取新值；插件激活时不要依赖某个作用域值已存在，始终传合理默认值并做范围校验。
- 读取发生在服务端 `ctx.route` 处理期间时，`ctx.settings.get` 自动采用本次请求的用户和书籍上下文；仅在 `activate` 时缓存的值不会随设置变化，应在请求/事件处理函数内读取。客户端插件上下文不暴露 `ctx.settings`，需要界面参数时通过自己的 `ctx.api.get('/settings')` 或 `ctx.app.getPreferences()` 获取。

### `ctx.on(event, handler)`：监听核心写作事件

```js
ctx.on('chapter.saved', async ({ chapter, delta }) => {
  if (delta.words > 0) {
    // 记录贡献等
  }
});
```

- 事件名只能是小写字母、数字、下划线、点和连字符，且以字母开头。`handler` 可以是异步函数，宿主会**按注册顺序依次 `await`**；一个处理函数抛错只记录日志，不影响后续处理函数或主业务。
- 返回取消订阅函数；插件停用/重载时宿主会自动移除该插件所有事件监听。
- 只有服务端核心发出的以下事件会被分发（`src/core.mjs`）；事件载荷里的对象是深拷贝或业务层的新对象，**修改载荷不会回写书稿数据**：

| 事件名 | 触发时机 | 载荷 |
| --- | --- | --- |
| `book.created` | 新建书成功 | `{ book }` |
| `book.updated` | 书资料更新且修订号变化 | `{ book, previous }` |
| `book.deleted` | 删除书成功 | `{ book }`（被删除的书，含 `id` 与章节信息） |
| `chapter.created` | 在书里新建章节成功 | `{ chapter, book }` |
| `chapter.saved` | 章节 PATCH 成功（包括只改标题、正文或两者） | `{ chapter, book, delta: { words, characters }, previous: { title, wordCount } }` |
| `chapter.deleted` | 删除章节成功 | `{ chapter, book }`（`book` 是删除后剩余目录） |
| `chapters.reordered` | 章节重排成功且修订号变化 | `{ book }` |

- `delta.words` / `delta.characters` 是本次保存前后的净变化（可为负）；`delta.words > 0` 才说明保存带来了净新增字数。每日目标插件据此累计当天进度，删除书时灵感模板据此清理插件数据。
- 删除书籍不会为其中每一章单独发 `chapter.deleted`；需要按书清理请监听 `book.deleted`。需要注意事件只在**通过核心业务层成功完成变更**时发出；直接改 JSON 文件不会触发事件。

### 直接调用核心：`ctx.core`

服务端 `ctx.core` 暴露与主程序 REST API 相同的核心业务方法（与界面共享同一份数据与修订控制）：

```js
await ctx.core.getLibrary()
await ctx.core.getBook(bookId)
await ctx.core.createBook({ title, author?, description? })
await ctx.core.updateBook(bookId, patch)
await ctx.core.deleteBook(bookId)
await ctx.core.createChapter(bookId, { title?, content? })
await ctx.core.getChapter(chapterId)
await ctx.core.updateChapter(chapterId, patch)
await ctx.core.deleteChapter(chapterId)
await ctx.core.reorderChapters(bookId, { chapterIds, rev })
```

- 这些方法成功时会走正常校验、落盘并触发对应核心事件；失败会抛出错误（校验错误、未找到、版本冲突等）。大多数简单插件只需 `getBook` / `getChapter` 读数据，或直接使用自己的接口与存储；只有需要把插件功能深度接入书稿时才直接写核心。
- 更新章节时 `patch` 需要带 `rev`（以及要改的 `title` / `content`）；缺少或版本不匹配会报冲突。**不要**用核心写接口绕过用户在编辑器里的未保存内容：在保存前调用 `updateChapter` 可能与稍后的自动保存冲突。导出、统计、查词类插件只读即可。

### `ctx.log(...)` 与 `ctx.plugin`

`ctx.log(...args)` 以 `[plugin:<id>]` 前缀打印到服务端终端；`ctx.plugin` 是只读清单信息。

## 界面与安全的实用约定

- **纯前端插件**：只声明 `client`（可选 `styles`），可以完全在前端用 `ctx.library` 读取书稿、用 DOM/Blob 自行展示或导出（参考 `plugins/export-book`）。不需要服务端接口。
- **纯服务端插件**：只声明 `server`，提供接口或监听事件、存储数据，不显示自己的界面；其数据可被外部脚本通过 `/api/ext/<id>/...` 使用，或由其他工具读取 `data/plugin-data/<id>.json`。
- **前后端都有的插件**：用 `ctx.api` 调自己 `ctx.route` 注册的接口。接口路径与浏览器端调用路径要自己保持一致（模板的 `/items`）。
- **转义与 DOM**：如果插件用 `innerHTML` 插入用户输入或书稿，务必自行转义 HTML（模板全部用 `textContent`/DOM API 构建节点，天然避免注入）。不要假设主界面已有的 CSS 类一定稳定，给插件自带样式并使用唯一前缀。
- **主题变量**：主界面在根元素提供 `--bg`、`--surface`、`--surface-2`、`--paper`、`--text`、`--text-soft`、`--muted`、`--faint`、`--border`、`--border-strong`、`--accent`、`--accent-strong`、`--accent-soft`、`--accent-text`、`--gold`、`--success`、`--success-soft`、`--danger`、`--danger-soft` 等变量，并随浅色/深色主题切换。模板的 `client.css` 为每个变量都写了回退值，可在两种主题下正常显示。
- **面板挂载点**：`ctx.ui.addPanel(...).mount(root, ...)` 收到的 `root` 是宿主提供的 `.plugin-card-body` 容器，不是调用方给的空白 `<div>`。请保留 `root` 本身，把插件内容插进它内部；如果要用自己的类控制 CSS 变量、状态样式或容器查询（`container-type`），给 `root` 加一个带插件前缀的类，并在 `mount` 返回的清理函数里移除它，样式写在该类的后代选择器下（参考番茄钟的 `.pomo`）。宿主在切换/重绘面板时会用自己的逻辑清空挂载区，不要替换掉 `root`。
- **性能与状态**：`ctx.onState` 与编辑器输入同步触发，不要在回调里做昂贵计算或无条件的 `innerHTML` 重建；只在自己关心的字段变化时更新（参考模板只在换书时请求接口）。面板关闭/切换时必须让 `mount` 返回的清理函数释放监听、计时器、订阅。
- **错误可见**：服务端 `activate` 抛错、客户端入口加载失败、面板 `mount` 抛错都会在插件管理/工具卡片里展示错误；`ctx.route` 里的业务错误应返回合适的 4xx 响应，不要只 `console.log`。插件事件处理函数和界面回调错误不会让主程序崩溃，但用户可能看不到错误提示，重要的用户操作请自行 `ctx.app.notify(..., { type: 'error' })`。
- **移动端**：顶栏宽度有限，顶栏按钮文字过长或数量太多可能挤压布局；面板宽度在窄屏是整屏宽，表单控件应使用弹性布局，不要固定大宽度。

## 调试与测试建议

- 浏览器端：F12 → Console 过滤 `[plugin:<你的 id>]` 与 `[翎]`；Network 里筛选 `/api/ext/<你的 id>/` 查看请求/响应；`window.lingApp.getState()` 可在 Console 查看当前界面状态快照（只读调试用，不建议插件依赖这个私有调试入口，使用 `ctx` 即可）。
- 服务端：在 `activate` 里用 `ctx.log('loaded', ...)`；接口可用 `curl`/浏览器请求 `/api/ext/<id>/...`。服务运行终端里 `[plugin:<id>]` 日志会直接打印。
- 改完客户端入口后一般点「重新加载插件」即可；如果界面仍像旧代码，先检查插件管理是否显示加载错误，再强制刷新页面；改了服务端子模块或遇到异常缓存时重启服务。
- 想写自动化测试，可直接用 Node 的 `createApplication({ dataDir, pluginsDir, logger })` 在临时目录启动应用（先 `await app.listen(0, '127.0.0.1')` 拿随机端口），再请求接口与检查事件/存储；`tests/template.test.mjs` 就是把模板复制到临时 `pluginsDir` 后验证其激活、接口和停用行为的最小参考，`tests/pomodoro.test.mjs` 则演示了如何导入服务端纯函数测状态机，再通过真实应用接口验证校验、持久化与到期结算，且不需要浏览器。记得在 `finally` 里 `await app.close()` 并删除临时目录。

## 常见问题排查

| 现象 | 可能原因与处理 |
| --- | --- |
| 插件管理里「加载失败」或「不兼容」 | 看卡片下方的具体错误：常见是 `plugin.json` 不是合法 JSON、`id` 格式不对或重复、入口文件路径写错/不存在、入口没有导出 `activate(ctx)`；若是版本兼容，核对 `apiVersion`、`compat.minAppVersion`、`compat.formatVersion` 与宿主 `/api/plugins` 的 `host` 字段。修好清单后点「重新加载插件」；停在「不兼容」时开关不会强行激活。 |
| 界面样式丢失或按钮没出现 | 清单里的 `styles` 文件不存在或路径不对；`client.js` 的 `activate` 同步/异步抛错；界面入口加载失败会显示在插件管理（`clientError`）。F12 Console 看报错。 |
| 添加后刷新数据没了 | 是否通过 `ctx.storage.set/update` 写入（只改 `get()` 返回的克隆不会持久化）；是否每次用了新的 key；是否写到了不同的 `--data` 数据目录。 |
| 改了代码重新加载没变化 | 入口文件会带防缓存参数，但子模块不会；重启服务 + 强制刷新页面。 |
| 插件启用了但接口 404 | 是否声明了 `server` 且文件路径正确；`activate` 是否抛错；接口完整路径应为 `/api/ext/<id><route path>`；客户端 `ctx.api` 的路径应以 `/` 开头且不要重复写 `/api/ext/<id>`。 |
| 同 id 新插件默认没启用 | 这个 id 之前在当前数据目录被停用过。到插件管理打开开关，或换一个新 id。 |
| 状态栏一直不更新 | `render` 只在挂载时调用一次；需要自己保存 `root` 并在 `onState` 或操作完成后更新它。插件重载后旧 `root` 失效，新 `render` 会给新的容器。 |
| 命令里能搜到但执行报错 | 看 `run()` 里是否用了未保存的章节数据（先 `await ctx.app.saveCurrent()`）；看 F12 Console 对应 `[plugin:<id>]` 错误；在 `run` 内 `try/catch` 并 `ctx.app.notify(..., { type: 'error' })`。 |

更完整的可运行示例就在仓库里：`plugins/editor-plaintext`（纯文本引擎）、`plugins/editor-markdown`（Markdown 引擎）、`plugins/editor-richtext`（富文本引擎）、`plugins/daily-goal`（每日目标：状态栏 + 面板 + 命令 + **编辑器工具栏动作** + 接口 + 事件 + 存储）、`plugins/export-book`（纯前端导出）、`plugins/inspiration-inbox`（灵感收集箱：**编辑器工具栏动作 + 声明式设置 schema + 用户作用域上限**，同时保留 `plugin-template/inspiration-inbox` 作为可复制模板）、`plugins/pomodoro-timer`（番茄钟：服务端权威计时与到期结算 + 顶栏按钮 + 状态栏倒计时 + 工具面板 + 命令 + 多标签页同步）。
