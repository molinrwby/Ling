# 翎｜Windows x64 原生 Electron 预览 R1

1. 将整个 ZIP 解压到一个新目录，不要覆盖 R33。
2. 双击 `Launch-Ling.cmd`，无需管理员权限。首次启动会把应用和 Electron 45.7.0 复制到 `%LOCALAPPDATA%\LingNativePreview\r1`，请等待复制完成。之后仍从解压目录双击同一入口。
3. 第一次打开应是空书架。新预览的书稿保存在 `%LOCALAPPDATA%\LingNativePreview\profile\data`；不会自动读取、迁移或覆盖 R33 的「书房数据」。建议先用测试稿。日常写作可继续使用 R33。

本包不是签名安装版，不启用自动更新。原生窗口、保存和重开已在本机通过隔离测试，测试使用从 `%LOCALAPPDATA%` 运行的 Electron，且保持渲染器沙盒启用；不保证所有 Windows 配置均兼容，也不代表真实网盘同步已验证。

如果窗口没打开，可检查 `%LOCALAPPDATA%\LingNativePreview\profile\desktop.log` 是否生成，并反馈脱敏的错误信息。不要删除 `profile` 来排查启动，里面可能有你写入本预览的书稿。退出应用后备份整个 `profile`，再做任何手动迁移。
