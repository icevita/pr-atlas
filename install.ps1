# PR Atlas one-line installer for Windows (PowerShell 5.1 or 7):
#   irm https://raw.githubusercontent.com/icevita/pr-atlas/main/install.ps1 | iex
# Downloads PR Atlas to %USERPROFILE%\PR-Atlas (override with $env:PR_ATLAS_DIR), connects it to your AI CLI,
# and tells you how to add it to Chrome. Re-run to update. No administrator rights needed.
# Pinned to a tagged release:
#   $env:PR_ATLAS_VERSION='v3.15.0'; irm https://raw.githubusercontent.com/icevita/pr-atlas/v3.15.0/install.ps1 | iex
# Optional settings, as in install.sh: PR_ATLAS_VERSION, PR_ATLAS_SHA256 (of the .zip), PR_ATLAS_AGENT_LOCK=claude,
# PR_ATLAS_SELF_UPDATE=off|on (off by default for pinned installs), PR_ATLAS_REQUIRE_RESTRICTED=1.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest is very slow with the progress bar on PowerShell 5.1
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $Repo = 'icevita/pr-atlas'
  $Branch = if ($env:PR_ATLAS_BRANCH) { $env:PR_ATLAS_BRANCH } else { 'main' }
  $Dest = if ($env:PR_ATLAS_DIR) { $env:PR_ATLAS_DIR } else { Join-Path $HOME 'PR-Atlas' }

  $Tag = "$env:PR_ATLAS_VERSION"
  if ($Tag) {
    if ($Tag -match '^\d+\.\d+\.\d+$') { $Tag = "v$Tag" }
    if ($Tag -notmatch '^v\d+\.\d+\.\d+$') { throw "PR_ATLAS_VERSION must be a release tag like v3.15.0 (got: $Tag)" }
    $Url = "https://github.com/$Repo/archive/refs/tags/$Tag.zip"; $What = "$Repo@$Tag, pinned"
    if (-not $env:PR_ATLAS_SELF_UPDATE) { $env:PR_ATLAS_SELF_UPDATE = 'off' }  # a pinned install stays on its tag
  } else {
    $Url = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"; $What = "$Repo@$Branch"
  }
  $Tmp = Join-Path ([IO.Path]::GetTempPath()) ('pr-atlas-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $Tmp | Out-Null
  try {
    Write-Host "Downloading PR Atlas ($What)..."
    $Zip = Join-Path $Tmp 'pr-atlas.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Zip
    if ($env:PR_ATLAS_SHA256) {
      $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $Zip).Hash.ToLower()
      if ($got -ne $env:PR_ATLAS_SHA256.ToLower()) { throw "Checksum mismatch: expected $($env:PR_ATLAS_SHA256), got $got. Nothing was installed." }
      Write-Host 'Checksum matches'
    }
    $X = Join-Path $Tmp 'x'
    Expand-Archive -Path $Zip -DestinationPath $X
    $Src = Get-ChildItem -Directory $X | Select-Object -First 1
    if (-not $Src -or -not (Test-Path -LiteralPath (Join-Path $Src.FullName 'manifest.json'))) { throw 'Download looks wrong (no manifest.json).' }
    if ($Tag) {
      $v = (Get-Content -Raw -LiteralPath (Join-Path $Src.FullName 'manifest.json') | ConvertFrom-Json).version
      if ("v$v" -ne $Tag) { throw "The $Tag download says it is version $v. Nothing was installed." }
    }

    if (Test-Path -LiteralPath $Dest) {
      if (-not (Test-Path -LiteralPath (Join-Path $Dest 'manifest.json')) -or -not (Test-Path -LiteralPath (Join-Path $Dest 'host\pr_atlas_host.py'))) { throw "$Dest exists and is not PR Atlas. Set `$env:PR_ATLAS_DIR to another folder." }
      Write-Host "Updating $Dest"
      Get-ChildItem -Force -LiteralPath $Dest | Where-Object { $_.Name -ne '.git' } | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
      Get-ChildItem -Force -LiteralPath $Src.FullName | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $Dest -Recurse -Force }
    } else {
      Move-Item -LiteralPath $Src.FullName -Destination $Dest
    }
    Get-ChildItem -Recurse -File -LiteralPath $Dest | Unblock-File -ErrorAction SilentlyContinue  # drop "downloaded from the internet" marks
  } finally {
    Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
  }

  Write-Host ''
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Dest 'host\Install-Helper-Windows.ps1')
  if ($LASTEXITCODE -ne 0) { throw 'Helper setup did not finish (see the messages above). Fix that, then run this command again.' }

  Write-Host ''
  Write-Host 'Last step, in Chrome:'
  Write-Host '  - Got PR Atlas from the Chrome Web Store? You are done: reload your GitHub tabs.'
  Write-Host '  - Otherwise open chrome://extensions, switch on Developer mode (top right),'
  Write-Host "    click Load unpacked and choose $Dest"
  Write-Host "    Already loaded from $Dest? Just press reload on PR Atlas there."
  Write-Host ''
  Write-Host 'Then open a pull request on github.com and press Alt+Shift+A.'
}
