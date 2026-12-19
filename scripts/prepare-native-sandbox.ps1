$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$runtime = (Resolve-Path (Join-Path $root '_tmp/r45/node_modules/electron/dist')).Path
if (!(Test-Path -LiteralPath (Join-Path $runtime 'electron.exe') -PathType Leaf)) { throw 'Electron runtime not found.' }
$stage = Join-Path $root ('_tmp/native-sandbox-' + [guid]::NewGuid().ToString('N'))
$inputDir = Join-Path $stage 'probe'
New-Item -ItemType Directory -Path $inputDir | Out-Null
foreach ($name in 'native-electron-probe.cjs', 'native-electron-probe.mjs') {
    Copy-Item -LiteralPath (Join-Path $root "tests/$name") -Destination $inputDir
}
@'
@echo off
setlocal
cd /d "%TEMP%" || exit /b 2
set "ELECTRON_RUN_AS_NODE=1"
C:\LingProbeRuntime\electron.exe C:\LingProbeInput\native-electron-probe.mjs C:\LingProbeRuntime\electron.exe
echo Probe exit code: %errorlevel%
pause
'@ | Set-Content -LiteralPath (Join-Path $inputDir 'run.cmd') -Encoding ASCII
$runtimeXml = [Security.SecurityElement]::Escape($runtime)
$inputXml = [Security.SecurityElement]::Escape($inputDir)
$config = Join-Path $stage 'NativeProbe.wsb'
@"
<Configuration>
  <Networking>Disable</Networking>
  <ClipboardRedirection>Disable</ClipboardRedirection>
  <MappedFolders>
    <MappedFolder><HostFolder>$runtimeXml</HostFolder><SandboxFolder>C:\LingProbeRuntime</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$inputXml</HostFolder><SandboxFolder>C:\LingProbeInput</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>cmd.exe /d /c C:\LingProbeInput\run.cmd</Command></LogonCommand>
</Configuration>
"@ | Set-Content -LiteralPath $config -Encoding UTF8
Write-Output $config
