# Run with pwsh from the project root. Build in a new folder; publish only after tests pass.
param([Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]+$')][string]$Tag,
      [Parameter(Mandatory)][string]$ElectronDist,
      [Parameter(Mandatory)][string]$WebViewSdk,
      [string]$PreviousPortable,
      [switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/..").Path
if ((Get-Location).Path -ne $root) { throw 'Run from the project root' }
$dist=(Resolve-Path $ElectronDist).Path
$sdk=(Resolve-Path $WebViewSdk).Path
$wvCore="$sdk/lib/net462/Microsoft.Web.WebView2.Core.dll"
$wvForms="$sdk/lib/net462/Microsoft.Web.WebView2.WinForms.dll"
$wvLoader="$sdk/runtimes/win-x64/native/WebView2Loader.dll"
foreach ($file in @($wvCore,$wvForms,$wvLoader)) {
  $signature=Get-AuthenticodeSignature $file
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation(?:,|$)') {
    throw "Unverified WebView2 component: $file"
  }
}
$loaderCertificate=$signature.SignerCertificate
$loaderVersion=(Get-Item -LiteralPath $wvLoader).VersionInfo.ProductVersion
if ([string]::IsNullOrWhiteSpace($loaderVersion)) { throw 'WebView2 loader ProductVersion is missing' }
$sha256=[Security.Cryptography.SHA256]::Create()
try { $loaderPin=[BitConverter]::ToString($sha256.ComputeHash($loaderCertificate.RawData)).Replace('-','') }
finally { $sha256.Dispose() }
$version=(Get-Item "$dist/electron.exe").VersionInfo.ProductVersion
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected Electron version' }
$stage="_tmp/portable-$Tag"
$zip="release/翎-Windows-x64-便携预览版-$Tag.zip"
if ((Test-Path $stage) -or (Test-Path $zip) -or (Test-Path "$zip.sha256")) { throw 'Use a new build tag' }
New-Item -ItemType Directory -Path $stage | Out-Null
if (!$VerifyOnly) { New-Item -ItemType Directory -Path release -Force | Out-Null }
$env:TEMP=$env:TMP=(Resolve-Path _tmp).Path
$env:CSC_IDENTITY_AUTO_DISCOVERY='false'
$csc="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
function RunChecked([string]$program, [string[]]$arguments) {
  & $program @arguments
  if ($LASTEXITCODE -ne 0) { throw "$program failed: $LASTEXITCODE" }
}
RunChecked node @('scripts/build.mjs')
RunChecked npm.cmd @('test')
# Use the actual Electron runtime below for the index test; the build host may run Node 20.
$common=@('/nologo','/codepage:65001','/win32icon:build\icon.ico')
$target=(Resolve-Path $stage).Path
$wvArgs=@('/target:winexe','/platform:x64',"/r:$wvCore","/r:$wvForms",'desktop\Start.cs','desktop\StudyWindow.cs')
RunChecked $csc ($common + $wvArgs + @('/define:WEBVIEW_HOST',"/out:$target\启动翎.exe"))
Copy-Item $wvCore,$wvForms,$wvLoader -Destination $stage
Copy-Item "$sdk/LICENSE.txt" "$stage/WebView2-LICENSE.txt"
Copy-Item "$sdk/NOTICE.txt" "$stage/WebView2-NOTICE.txt"
RunChecked $csc ($common + @('/target:exe','/define:LOCAL_CONSOLE',"/out:$target\本机书房.exe",'desktop\Start.cs'))
RunChecked node @('node_modules/electron-builder/cli.js','--win','dir','--x64','--publish','never',"--config.directories.output=$stage","--config.electronDist=$dist","--config.electronVersion=$version",'--config.win.signAndEditExecutable=false')
Copy-Item docs/DESKTOP-PREVIEW.md "$stage/使用说明.txt"
$archive="$stage/candidate.zip"
RunChecked tar @('-a','-cf',$archive,'-C',$stage,'启动翎.exe','本机书房.exe','使用说明.txt','win-unpacked','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','WebView2-LICENSE.txt','WebView2-NOTICE.txt')
$names=tar -tf $archive
if ($LASTEXITCODE -or !$names -or ($names -match '书房数据|check-profile|check-ui.js|catalog.sqlite|library.json|auth.json|running.lock')) { throw 'Unexpected archive contents' }
$verify=(New-Item -Type Directory "$stage/verify package").FullName
RunChecked tar @('-xf',$archive,'-C',$verify)
RunChecked node @('scripts/audit-portable-source.mjs',$verify)
RunChecked node @('tests/portable-signature.mjs',$verify,$loaderPin,$loaderVersion)
RunChecked node @('tests/portable-launcher.mjs',$verify)
$previousPackagedRoot=$env:LING_TEST_PACKAGED_ROOT
try {
  $env:LING_TEST_PACKAGED_ROOT=Join-Path $verify 'win-unpacked'
  RunChecked node @('--test','tests/desktop-listen.test.mjs')
} finally { $env:LING_TEST_PACKAGED_ROOT=$previousPackagedRoot }
RunChecked node @('tests/local-console.mjs',$verify)
$previousSnapshotHints=$env:LING_TEST_SNAPSHOT_READ_HINTS
$previousSnapshotSchema=$env:LING_TEST_SNAPSHOT_CHAPTER_SCHEMA
try {
  $env:LING_TEST_SNAPSHOT_READ_HINTS='1'
  $env:LING_TEST_SNAPSHOT_CHAPTER_SCHEMA='1'
  RunChecked node @('tests/packed-desktop.mjs',"$verify/win-unpacked")
} finally {
  $env:LING_TEST_SNAPSHOT_READ_HINTS=$previousSnapshotHints
  $env:LING_TEST_SNAPSHOT_CHAPTER_SCHEMA=$previousSnapshotSchema
}
RunChecked node @('tests/portable-crash.mjs',"$verify/win-unpacked")
# Even without a previous release, rehearse the restore guard using two
# independent copies of the candidate. With a previous release, also cover upgrade.
$previousRestoreGuard=$env:LING_TEST_RESTORE_AUTH_GUARD
$previousRestoreArchive=$env:LING_TEST_RESTORE_ARCHIVE
try {
  $env:LING_TEST_RESTORE_AUTH_GUARD='1'
  $env:LING_TEST_RESTORE_ARCHIVE='1'
  $upgradeSource=$verify
  if ($PreviousPortable) { $upgradeSource=$PreviousPortable }
  RunChecked node @('tests/portable-upgrade.mjs',$upgradeSource,$verify)
} finally {
  $env:LING_TEST_RESTORE_AUTH_GUARD=$previousRestoreGuard
  $env:LING_TEST_RESTORE_ARCHIVE=$previousRestoreArchive
}
$previousNodeMode=$env:ELECTRON_RUN_AS_NODE
$previousSqliteRequirement=$env:LING_REQUIRE_DESKTOP_SQLITE
try {
  $env:ELECTRON_RUN_AS_NODE='1'
  $env:LING_REQUIRE_DESKTOP_SQLITE='1'
  $env:LING_TEST_PACKAGED_ROOT=Join-Path $verify 'win-unpacked'
  # Pipe the GUI-subsystem executable so PowerShell waits for its test exit code.
  & "$verify/win-unpacked/翎.exe" --test tests/desktop-index.test.mjs | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Packaged SQLite test failed: $LASTEXITCODE" }
} finally {
  $env:ELECTRON_RUN_AS_NODE=$previousNodeMode
  $env:LING_REQUIRE_DESKTOP_SQLITE=$previousSqliteRequirement
  $env:LING_TEST_PACKAGED_ROOT=$previousPackagedRoot
}
$probe=(New-Item -ItemType Directory "$stage/window-probe").FullName
Copy-Item "$verify/win-unpacked" -Destination $probe -Recurse
Copy-Item $wvCore,$wvForms,$wvLoader -Destination $probe
RunChecked $csc ($common + @('/target:exe','/platform:x64',"/r:$wvCore","/r:$wvForms", "/out:$probe\music-link-test.exe",'desktop\StudyWindow.cs','tests\music-external-window.cs'))
RunChecked "$probe/music-link-test.exe" @()
RunChecked $csc ($common + @('/target:exe','/platform:x64',"/r:$wvCore","/r:$wvForms", "/out:$probe\save-receipt-test.exe",'desktop\StudyWindow.cs','tests\webview-save-receipt.cs'))
RunChecked "$probe/save-receipt-test.exe" @()
RunChecked $csc ($common + $wvArgs + @('/define:WEBVIEW_HOST,WINDOW_TEST',"/out:$probe\启动翎.exe"))
RunChecked node @('tests/desktop-window.mjs',$probe)
if ($VerifyOnly) {
  Write-Output "Verified local candidate: $archive. Not published."
  return
}
[IO.File]::Copy((Resolve-Path $archive).Path,(Join-Path $root $zip),$false)
$hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
$checksumPath=Join-Path $root "$zip.sha256"
$line=$hash+'  '+[IO.Path]::GetFileName($zip)+"`n"
[IO.File]::WriteAllText($checksumPath,$line,[Text.UTF8Encoding]::new($false))
$hash
