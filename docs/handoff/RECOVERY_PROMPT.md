# 未来 AI 恢复提示词（可直接复制）

> 你要接手「翎」，先恢复环境和事实，不默认开始改代码或部署。目标是 30 分钟内定位可继续开发的起点，不把读文档、下载依赖或健康接口当作全功能验证。
>
> 1. 从仓库根读 `docs/handoff/HANDOFF.md`、`PROJECT_OVERVIEW.md`、`ARCHITECTURE.md`、`DECISIONS.md`、`RUNBOOK.md`、`KNOWN_ISSUES.md`。读 `README.md`，但遇版本或 `--local` 不一致以源码为准。再读项目约定、`package.json`、`package-lock.json`、`src/release-version.json`、`src/compat.mjs`、`src/server.mjs`；任务涉及发布/插件再打开交接中指向的专项文档。
> 2. 运行 `git status --short --untracked-files=all`、`git rev-parse HEAD`、`git branch -vv`、`git log -10 --oneline`、`git diff -- package-lock.json`。确认当前目录包含已审查的工作树或冻结快照；若只看到 `v0.2.3`，请指出缺少 0.2.5 数据源，不从旧制品、原型、日志猜补源码。禁止为做验证而 `git reset --hard`、`git clean` 或 `git add .`。
> 3. 核对 Node/npm；如需从零安装，用副本执行 `npm ci`。运行 `npm run release:check`、`npm run build`。按 RUNBOOK 以新 `--data` 和回环端口启动，查 `/api/health`；在隔离库尝试写一章、重启重读。生产库和真实书稿不用于冒烟。结束清理自己启动的进程。
> 4. 跑迁移、备份、授权和用户处置定向测试，再按时限运行全量；比较 `KNOWN_ISSUES.md`。区分已复现、历史有证据、没有测试、与预期不符。不因为看到已知失败就忽略新增失败。若改授权，先读 `docs/BOOK_PLUGIN_ACCESS.md` 和 `docs/书稿处置API.md`，核对 UI 和真实后端契约。
> 5. 汇报：当前分支/提交/工作树来源，应用及书库版本，启动/构建/测试结果，尚缺的材料、两三个有优先级的后续动作。权限不足或证据冲突先列问题。不要读取或复制密码、会话、密钥或真实书稿，不打包发布、不接触线上，除非这次已明确授权。

**通过标准**：能说明从哪份源码启动了哪种书房、数据写到了哪个隔离目录、哪些功能已验证、哪些失败是当前已知，且能给出第一项可安全推进的任务。如果缺完整源码，报告「只能恢复上下文，不能复现工作树」，不要伪造通过。
