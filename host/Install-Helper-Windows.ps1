# PR Atlas: connect the Chrome extension to an AI on this Windows PC (Claude Code, Codex or GitHub Copilot CLI).
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File "C:\path\to\pr-atlas\host\Install-Helper-Windows.ps1"
# or double-click Install-Helper-Windows.cmd next to it. Safe to re-run (after installing a new AI CLI, say).
# Nothing here needs administrator rights: everything goes under your user (HKCU and %LOCALAPPDATA%).
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$DevId = 'adabhbfbnhdnkkmcniocbgdapnmbigkh'    # unpacked builds: fixed by the "key" in manifest.json
$StoreId = 'dkhjlcnkihdmphcanbipoomphadcpilc'  # Chrome Web Store item
$HostName = 'com.pratlas.claude'
$App = Join-Path $env:LOCALAPPDATA 'PR-Atlas'  # must match platform_dirs() in pr_atlas_host.py

Write-Host 'PR Atlas - helper installer (Windows)'
Write-Host ''

# 1. A fresh PATH (user + machine), so tools installed after Chrome started are still found
$FullPath = (@([Environment]::GetEnvironmentVariable('Path', 'User'), [Environment]::GetEnvironmentVariable('Path', 'Machine'),
               (Join-Path $HOME '.local\bin'), (Join-Path $env:APPDATA 'npm')) | Where-Object { $_ }) -join ';'
$env:Path = "$FullPath;$env:Path"

function Find-Cmd($name) {
  $c = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { $c.Source } else { $null }
}

# 2. A real Python 3.8+ (not the Microsoft Store "python" alias, which only opens the Store)
$Py = $null
foreach ($try in @(@('py', '-3'), @('python'), @('python3'))) {
  $exe = Find-Cmd $try[0]
  if (-not $exe) { continue }
  try {
    # no double quotes in the code: Windows PowerShell 5.1 drops them when it passes arguments to programs
    $pyArgs = @($try | Select-Object -Skip 1) + @('-c', 'import sys; assert sys.version_info >= (3, 8); print(sys.executable)')
    $out = (& $exe @pyArgs 2>$null | Select-Object -Last 1)
    if (-not $out) { continue }
    $out = $out.Trim()
    # Microsoft Store Python redirects its AppData writes into a private copy that git and the AI CLIs can't see
    if ($out -like '*\WindowsApps\*') { $storePy = $out; continue }
    if (Test-Path -LiteralPath $out) { $Py = $out; break }
  } catch { }
}
if (-not $Py) {
  if ($storePy) { Write-Host "! Only the Microsoft Store Python was found ($storePy). PR Atlas can't use it: it hides its files from other programs." }
  Write-Host '! Python 3.8 or newer was not found. Install it from https://www.python.org/downloads/windows/'
  Write-Host '  (or run: winget install Python.Python.3.12), then run this installer again.'
  exit 1
}

# 3. Install the helper
New-Item -ItemType Directory -Force -Path $App | Out-Null
Copy-Item -Force -LiteralPath (Join-Path $Here 'pr_atlas_host.py') -Destination (Join-Path $App 'pr_atlas_host.py')
$Wrapper = Join-Path $App 'pr-atlas-host.cmd'
$HereHost = Join-Path $Here 'pr_atlas_host.py'
# Prefers the helper inside the extension folder, so updating the extension updates the helper too.
function Esc($s) { $s -replace '%', '%%' }  # % is special in batch files
$lines = @(
  'setlocal',
  ('set "PATH=' + (Esc $FullPath) + ';%PATH%"'),
  'set "PA_HOST=%~dp0pr_atlas_host.py"',
  ('if exist "' + (Esc $HereHost) + '" set "PA_HOST=' + (Esc $HereHost) + '"'),
  ('"' + (Esc $Py) + '" -X utf8 "%PA_HOST%" %*')
)
# Only for folders with non-English names: chcp 65001 makes cmd read the rest of the file as UTF-8.
$utf8 = ($lines -join '') -match '[^\x00-\x7F]'
$cmd = (@('@echo off') + $(if ($utf8) { @('chcp 65001 >nul') } else { @() }) + $lines) -join "`r`n"
[IO.File]::WriteAllText($Wrapper, $cmd + "`r`n", (New-Object Text.UTF8Encoding $false))
$Config = Join-Path $App 'config.json'
if (-not (Test-Path -LiteralPath $Config)) { [IO.File]::WriteAllText($Config, '{ "use_subscription": true, "repos": {} }') }
# Admin settings, from the one-line installer's environment (see "Optional settings for organizations" in the README).
# Unset variables leave the current setting alone, so a plain re-run never lifts a lock.
$Set = @()
if ($env:PR_ATLAS_AGENT_LOCK) { $Set += "agent_lock=$($env:PR_ATLAS_AGENT_LOCK)" }
if ($env:PR_ATLAS_SELF_UPDATE) { $Set += "self_update=$($env:PR_ATLAS_SELF_UPDATE)" }
if ($env:PR_ATLAS_REQUIRE_RESTRICTED) { $Set += "require_restricted=$($env:PR_ATLAS_REQUIRE_RESTRICTED)" }
if ($Set.Count) {
  $out = & $Py -X utf8 $HereHost --configure @Set
  if ($LASTEXITCODE -ne 0) { throw 'Could not save the PR Atlas settings (see above).' }
  Write-Host "Settings:     $out"
}

# 4. Native-messaging manifest + registry key for each Chromium browser (all under HKCU)
$Manifest = [ordered]@{
  name = $HostName; description = 'PR Atlas AI helper'; path = $Wrapper; type = 'stdio'
  allowed_origins = @("chrome-extension://$DevId/", "chrome-extension://$StoreId/")
}
$ManifestPath = Join-Path $App "$HostName.json"
[IO.File]::WriteAllText($ManifestPath, ($Manifest | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
$Browsers = [ordered]@{
  'Chrome' = 'Software\Google\Chrome'; 'Chromium' = 'Software\Chromium'; 'Edge' = 'Software\Microsoft\Edge'
  'Brave' = 'Software\BraveSoftware\Brave-Browser'; 'Vivaldi' = 'Software\Vivaldi'
}
foreach ($b in $Browsers.Keys) {
  # CreateSubKey makes any missing parent keys; the default value points Chrome at the manifest file
  $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("$($Browsers[$b])\NativeMessagingHosts\$HostName")
  $key.SetValue('', $ManifestPath)
  $key.Close()
  Write-Host "Registered for $b"
}

Write-Host ''
Write-Host "Extension:    $StoreId (Chrome Web Store), $DevId (from GitHub)"
Write-Host "Python:       $Py"
function Show($label, $name, $hint) {
  $exe = Find-Cmd $name
  if ($exe) {
    $v = '?'
    try { $v = (& $exe --version 2>$null | Select-Object -First 1) } catch { }
    Write-Host ("{0,-13} {1} ({2})" -f $label, $exe, $v)
  } else { Write-Host ("{0,-13} not found{1}" -f $label, $hint) }
  return [bool]$exe
}
$a = Show 'Claude Code:' 'claude' ''
$b = Show 'Codex:' 'codex' ''
$c = Show 'Copilot CLI:' 'copilot' ''
if (-not ($a -or $b -or $c)) {
  Write-Host '! No AI found. Install one and sign in, then run this installer again:'
  Write-Host '    Claude Code:  irm https://claude.ai/install.ps1 | iex   then run: claude'
  Write-Host '    Codex:        npm i -g @openai/codex   then run: codex'
  Write-Host '    Copilot CLI:  npm i -g @github/copilot   then run: copilot  and /login'
}
$null = Show 'Git:' 'git' ' (install Git for Windows so the AI can read the whole repository, not just the diff)'
$null = Show 'GitHub CLI:' 'gh' ' (optional; git credentials are used instead)'
Write-Host ''
Write-Host 'Self-test:'
try { & $Wrapper --self-test } catch { Write-Host $_ }
Write-Host ''
Write-Host 'Done. Reload any open GitHub tabs, open a PR and press Alt+Shift+A.'
