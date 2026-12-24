# 运行手册

## 本地恢复：先用空书库（PowerShell，仓库根目录）

要求 Node.js ≥20；快照验证使用 Node `20.10.0` / npm `10.2.3`。先核对 [HANDOFF](HANDOFF.md) 中的工作树来源。`npm ci` 会重建 `node_modules`，应在恢复副本执行；如果与锁文件不一致，先查原因，不用 `npm install` 静默更新锁文件。

```powershell
node -v; npm -v
npm ci
npm run release:check
npm run build
$probe = Join-Path $PWD ('_tmp/handoff-' + [guid]::NewGuid().ToString('N'))
node src/server.mjs --host 127.0.0.1 --port 4399 --data "$probe"
```

另开终端：`Invoke-RestMethod http://127.0.0.1:4399/api/health`，当前源码预期 `ok=true`、`version=0.2.5`、`libraryVersion=2`、`authMode=multi`。浏览器访问同端口，在隔离库创建主人及一本测试书，写一章、刷新/重启后重新打开核对；做完 `Ctrl+C`。端口冲突则换端口并同步改 URL。`npm start` 会预构建、默认使用项目 `data/` 和端口 4317，不用于恢复冒烟。当前 CLI 不接受旧 README 的 `--local`；测试通过 `createApplication({ authMode: 'local', ... })`，桌面启动按 `.desktop-local` 和 `auth.json` 判断，不要强制重置真实库身份。

## 配置名（示例不含凭据）

| 范围 | 设置 |
| --- | --- |
| 服务 | `LING_HOST=127.0.0.1`、`LING_PORT=4399`（CLI `--host/--port` 优先）；数据用 `--data <隔离路径>`；`--open` 只负责打开浏览器 |
| 代理 / 诊断 | `LING_TRUST_LOOPBACK_PROXY=1` 仅在核实受控回环反代后开启；`LING_COLLAB_DEBUG` 仅隔离排查，正常未设置 |
| Electron | `LING_DESKTOP_USERDATA` 和 `LING_DESKTOP_DATA` **都**指向不同于正式书房的测试路径；`LING_DESKTOP_CLOUD_URL` 是云端地址回退来源，例如 `https://bookroom.example.invalid`；`LING_DESKTOP` / `LING_PARENT_PIPE` 由宿主传给服务，不是日常手工设置 |
| Windows 发布 | `LING_UPDATE_URL`；构建嵌入 `LING_BUILD_UPDATE_FEED`、`LING_BUILD_UPDATE_PUBLISHER`、`LING_BUILD_UPDATE_CERT_SHA256`，详见 [签名升级验收](../签名升级验收.md)。构建缓存：`ELECTRON_BUILDER_CACHE`、`ELECTRON_BUILDER_BINARIES_MIRROR`（按发布机配置） |
| Android | [capacitor.config.json](../../capacitor.config.json)；[MainActivity.java](../../android/app/src/main/java/cn/ling/writing/MainActivity.java) 中可选的正式更新配置，未批准则留空；详见 [安卓更新](../安卓端独立更新发布.md) |

## 数据、迁移、恢复

- `src/compat.mjs` 的 `LIBRARY_VERSION=2`；本机默认库仅核验到 `library.json.version=2`，未检查用户内容。不需要数据库服务或 SQL migration 命令。Store 启动时处理 v1→v2，先在 `migrations-backup/` 做强制快照；遇未知版本、坏索引或快照失败就停止，不手改版本号。
- 备份真实库必须保护整个数据目录、账号、版本和用户持续写入的一致性。应用内备份默认运行中每 6 小时检查，内容变化才备份，保留最近 14 份自动备份；停机不补跑。恢复前应保留安全快照，在隔离副本检查章节、协作、历史、账号和插件授权。备份可能含敏感身份/会话资料和原稿，不进 Git。
- 恢复中断后别删标记、别直接启动写入。保留原目录、暂存和备份；先看 [桌面预览说明](../DESKTOP-PREVIEW.md)，然后对副本执行 `node scripts/inspect-interrupted-restore.mjs <书库数据目录>`。代码回滚不等同于恢复旧数据。

## 测试、构建、发布

- 每次正式更新先递增 `src/release-version.json` 的应用版本，并同步 `package.json` 和锁文件；维护 Android 版本序号。为同一版本在 `src/official-release-notes.json` 追加正式公告，保留历次记录。运行 `npm run build`，构建会检查当前版本具有已生效的公告。
- 网页发布包同时包含应用版本、公告清单和新前端。发布后用测试账号确认 `/api/release-notes/unread` 返回本次版本并验证网页弹窗，再检查确认后可以从更新记录回看。

```text
node --test tests/migration.test.mjs tests/backup.test.mjs tests/manuscript-access.test.mjs tests/user-deletion.test.mjs
npm test
npm run desktop:pack
npm run desktop:dist
npm run android:sync
# 进入 android/，Windows: .\gradlew.bat assembleDebug
```

- 当前全量测试不是绿线，见 [KNOWN_ISSUES](KNOWN_ISSUES.md)。构建版本读 `src/release-version.json`，协调 `package.json`、锁文件及 Android 递增 code；Android 实际工具链从项目 Gradle 配置核对（历史开发使用 JDK 21 和 SDK 34），不把 debug 包当正式发布。
- PC 正式打包前核验解包的源码和构建产物；便携包、原生安装器、历史 WebView2 预览是不同制品。系统设置若遗留 `ELECTRON_RUN_AS_NODE=1`，启动 Electron **之前**就在该进程/启动器环境清除；Node 服务子进程的内部设置不要一起删。NSIS 的 winCodeSign 解压问题见 [KNOWN_ISSUES](KNOWN_ISSUES.md)。
- **仅获当次部署授权后**：从可追溯冻结源码构建、验证归档 SHA-256、建立可恢复数据备份及独立旧代码备份、先试验环境验证，再按现有运维方式更新。历史环境为 维护者指定的部署目录、`ling.service`、回环端口 `4317`、数据 维护者指定的数据目录，经 HTTPS 反代；部署前重新确认这些值、权限、回退窗口和服务配置。不要包装 `data/`、`node_modules/`、日志或调试制品；不要覆盖生产数据。账号/登录凭据由负责人通过批准渠道提供，不写文档。
- 部署后核对 `systemctl is-active ling.service`、本机和反代两侧 `/api/health`、正在服务的前端与包一致；只用专门测试书和账号验收。不通过先保全日志/数据，对照旧代码回退，不自动拿旧库覆盖用户新写入内容。完整标准：[三端发布](../三端发布.md)。
