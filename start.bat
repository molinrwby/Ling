@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js。请先安装 Node.js 20 或更新版本：https://nodejs.org/
  echo 安装完成后重新双击 start.bat。
  pause
  exit /b 1
)

node src\server.mjs --open %*
if errorlevel 1 (
  echo.
  echo 翎已退出或启动失败，请查看上面的提示。
  pause
)
