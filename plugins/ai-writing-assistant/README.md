# AI 写作台

翎（墨笺写作工具）插件 `ai-writing-assistant`。保留右下角 AI 气泡、选区菜单与编辑器动作，并在气泡面板内提供连续聊天和自由写作需求输入；生成结果先在预览区展示，用户明确点击后才插入或替换正文。AI 气泡可按住拖动，位置按当前账号保存在浏览器本机；双击气泡恢复默认右下角位置，窗口缩放会自动限制在可视区域内。

## 安全配置

- 插件服务端只接受 HTTPS 的 OpenAI 兼容 Chat Completions 地址，固定拼接 `/chat/completions`，不转发 Cookie/来路 Header，不允许重定向，30 秒超时，限制提示词与响应大小。
- 共享书房配置通过服务端 `PATCH /api/ext/ai-writing-assistant/bookroom-config` 写入，只有当前书房 owner 或 bookroom manager 可改；普通成员只能查看设置并按开关使用；密钥只从服务进程环境变量 `LING_AI_WRITING_SHARED_API_KEY` 读取，GET/state 永不返回密钥，也不接受浏览器写入密钥。
- 个人配置通过 `PATCH /api/ext/ai-writing-assistant/me/config` 写入，仅当前账号生效；API 密钥仅用于当前请求，不回传。
- 共享密钥不再写入 `ctx.storage`；生产部署需在服务启动配置中设置 `LING_AI_WRITING_SHARED_API_KEY`，再重启服务生效。个人 API 密钥仍按当前账号保存于 `ctx.storage`，只用于个人来源请求。

## 预设

共享 API 可附带 v1 预设 JSON：`version`、`name`、`role`，可选 `tone`、`preferences`；总大小最多 32 KB，单字段最多 2000 字符。预设只在共享 API 请求中使用。

## 本地验证

```powershell
node --check server.mjs
node --input-type=module -e "import fs from 'node:fs'; const code=fs.readFileSync('client.js','utf8'); new Function(code.replace(/^export /gm,''));"
```

这是非流式首版；不支持 SSE、任意 URL 代理、自动回退到另一个来源或自动写回正文。
