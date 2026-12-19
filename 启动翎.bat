@echo off
setlocal
cd /d "%~dp0"
rem 清除可能由开发环境遗留的 Electron Node 模式变量。
set "ELECTRON_RUN_AS_NODE="
if exist "%~dp0release\win-unpacked\翎.exe" (
  start "翎" "%~dp0release\win-unpacked\翎.exe" %*
) else (
  echo 未找到 release\win-unpacked\翎.exe，请先执行 npm run desktop:pack。
  pause
  exit /b 1
)
endlocal
