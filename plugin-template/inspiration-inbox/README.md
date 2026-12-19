# 灵感收集箱（插件模板）

一个可以直接运行、也适合直接改造成自己插件的最小示例。它同时包含浏览器端界面和服务端接口：

- 顶栏出现「✦ 灵感箱」按钮；
- 底部状态栏显示当前书已收集的灵感条数；
- `Ctrl/Cmd + K` 命令面板里可以搜索「打开灵感收集箱」；
- 「扩展中心 → 工具」里的面板可给当前书添加/删除灵感短句（每条最多 500 字、最多 200 条）；
- 数据通过插件自己的服务端接口写入 `data/plugin-data/inspiration-inbox.json`；
- 当一本书被删除时，插件监听 `book.deleted` 事件清理它的灵感。

## 三步启用

1. 把整个 `inspiration-inbox` 文件夹复制到项目的 `plugins/` 目录下（与 `daily-goal`、`export-book` 并列）。
2. 打开翎，在顶栏「扩展」→「插件管理」中点击「重新加载插件」；也可以重启服务。
3. 顶栏出现「灵感箱」即加载成功。点按钮或按 `Ctrl/Cmd + K` 搜索「灵感」即可打开。

> 模板故意放在 `plugin-template/` 而不是 `plugins/`，不会自动启用，也不会影响默认内置插件数量。复制进 `plugins/` 后，它的 `defaultEnabled` 为 `true`，首次会被启用；之后可在插件管理里关掉。

## 改造清单

- 改 `plugin.json` 的 `id`、`name`、`version`、`description`、`author`（`id` 只能用小写字母、数字、连字符，且不要和已有插件重复）。
- 客户端把 `inspiration-inbox` 相关的服务端接口路径 `/items` 保持不变或同步修改；类名统一用 `inbox-` 前缀，避免污染其他界面。
- 服务端 `ctx.route` / `ctx.storage` / `ctx.on` 的用法见本目录 `server.mjs` 内注释；更完整的 API、事件清单、限制与排错说明见 [插件开发指南](../../docs/PLUGIN_GUIDE.md)。

## 文件

| 文件 | 作用 |
| --- | --- |
| `plugin.json` | 插件清单：声明两端入口、样式和默认启用状态 |
| `server.mjs` | 服务端 `activate(ctx)`：接口、存储、监听 `book.deleted` |
| `client.js` | 浏览器端 `activate(ctx)`：按钮、状态栏、面板、命令与接口调用 |
| `client.css` | 面板与状态栏样式，使用主界面已有的主题 CSS 变量 |
