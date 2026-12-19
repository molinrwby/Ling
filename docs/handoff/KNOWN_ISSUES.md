# 已知问题和风险（2026-12-20 快照）

| 优先级 | 证据 / 影响 | 建议 |
| --- | --- | --- |
| P0 | `master` 的 HEAD 是 0.2.3，但 0.2.5 关键源码、文档和测试仍有未跟踪文件；仅提交交接或保存 `git diff` 都不能还原。 | 按 [HANDOFF](HANDOFF.md) 保存经审查的源码快照，另存制品，不能 `git add .`。 |
| P1 | `public/src/app.js:2177–2202` 书主授权 UI 总提交 `chapterIds: []`，而 `src/manuscript-access.mjs:19–21` 对 `preview/read` 要求明确选择 1–500 章。正常 UI 配置正文权限会被 API 拒绝；全量 PUT 又只从启用的插件列表重建，可能清掉未展示的授权。 | 增加章节选择并保留未改/未展示条目，撤销显式确认；测创建、回显、保存和撤销。不能通过放宽服务端为默认全书来修。 |
| P1 | `/api/auth/users/:id/book-disposition` 可用，但 `public/src/app.js` 用户管理只看到停用/启用、角色与删除，没有处置入口。 | 接入列表、接收人筛选、转让原因、单本/批量确认及回收站状态；保持原子性、审计和删账号保护。 |
| P1 | 当前 `npm test` 退出 1：独立 API/模板先通过 6+1 项，主 Node 套件 147 项中 134 通过、13 失败。 | 不继承曾经的全绿结论；按下表单项重跑，定位工作树、夹具与运行环境差异后再定义发布门槛。 |
| P1 发布前 | Windows 原生 0.2.5 便携包曾因父环境 `ELECTRON_RUN_AS_NODE=1` 退出；修过启动器并重打包，NSIS 曾被 winCodeSign 符号链接权限阻塞。`release/` 历史 SHA 记录存在不一致。 | 在真正 Windows 用户环境测解包启动、保存、退出重开及云端切换；正式签名、安装/卸载和升级回环单独验收。 |
| P1 发布前 | Android 0.2.5 是 debug APK，正式更新源默认关闭。覆盖安装、OEM WebView/输入法、真实断网合并及正式签名分发没有本次验收证据。 | 先演练同签名、较高 `versionCode` 覆盖安装。签名不匹配不可要求卸载或清数据。 |
| P2 | README 示例含旧版本和已不接受的 `--local`；`release/发布状态-0.2.5.md` 同时有已部署和未部署段；同一版本号经历多次服务端热修。 | 以当前源码、实际哈希、带时间的部署证据为准，不拿旧包或 `/api/health` 的版本号判断所有功能是否在包里。 |

## 全量回归失败清单（按本次输出归类，未全量定位根因）

| 范围 | 失败项 |
| --- | --- |
| `tests/inspiration-inbox.test.mjs` | 69、70：字段迁移和真实宿主隔离/重新关联 |
| `tests/music-cloud.test.mjs`、`tests/music-companion.test.mjs` | 79、80：云接口、多人与单机；84、85：Windows/Android 无原生桥时音量 UI |
| `tests/plugin-compatibility.test.mjs`、`tests/plugin-isolation.test.mjs` | 99：宿主兼容契约；101：隔离夹具第 184 行期望 201，实际 400。夹具以当前 `plugins/inspiration-inbox/server.mjs` 模拟旧插件，但当前实现要求 `bookId`。保留拒绝越权覆盖，先修夹具真实性，别为让测试通过而放开授权。 |
| `tests/pomodoro.test.mjs` | 107、108、110、111、114：状态转换、循环、跳过、设置边界、重启结算 |

定向复核 `migration + manuscript-access + user-deletion + plugin-isolation`：11/12，唯一失败是上述 400/201。不要将上述全部归因于同一问题；也没有在交接中修改实现来让测试通过。
