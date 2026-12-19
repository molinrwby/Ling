@echo off
setlocal DisableDelayedExpansion
if not defined LOCALAPPDATA exit /b 2
set "BASE=%LOCALAPPDATA%\LingNativePreview"
set "TARGET=%BASE%\r1"
set "LING_DESKTOP_USERDATA=%BASE%\profile"
set "LING_DESKTOP_DATA=%BASE%\profile\data"
set "LING_UPDATE_URL="
set "ELECTRON_RUN_AS_NODE="
if not exist "%TARGET%\.ready" (
  call :stage
  if errorlevel 1 goto failed
)
if not exist "%TARGET%\runtime\electron.exe" goto failed
if not exist "%TARGET%\app\desktop\main.cjs" goto failed
if /i "%~1"=="--stage-only" exit /b 0
pushd "%TARGET%\app" || goto failed
start "" "%TARGET%\runtime\electron.exe" --user-data-dir="%LING_DESKTOP_USERDATA%" .
set "RESULT=%errorlevel%"
popd
if not "%RESULT%"=="0" goto failed
exit /b 0

:stage
if exist "%TARGET%" exit /b 2
if not exist "%~dp0runtime\electron.exe" exit /b 2
if not exist "%~dp0app\desktop\main.cjs" exit /b 2
set "STAGE=%BASE%\r1-staging-%RANDOM%-%RANDOM%"
mkdir "%STAGE%" || exit /b 2
robocopy "%~dp0runtime" "%STAGE%\runtime" /E /R:0 /W:0 /NFL /NDL /NJH /NJS /NP
if errorlevel 8 exit /b 2
robocopy "%~dp0app" "%STAGE%\app" /E /R:0 /W:0 /NFL /NDL /NJH /NJS /NP
if errorlevel 8 exit /b 2
echo ready>"%STAGE%\.ready" || exit /b 2
ren "%STAGE%" r1
if errorlevel 1 exit /b 2
if not exist "%TARGET%\.ready" exit /b 2
exit /b 0

:failed
echo Ling Native Preview could not launch. Your existing book library was not migrated.
echo Preview files: "%BASE%"
if /i not "%~1"=="--stage-only" pause
exit /b 2
