# PR Atlas one-line installer for Windows (PowerShell 5.1 or 7):
#   irm https://raw.githubusercontent.com/icevita/pr-atlas/main/install.ps1 | iex
# Downloads PR Atlas to %USERPROFILE%\PR-Atlas (override with $env:PR_ATLAS_DIR), connects it to your AI CLI,
# and tells you how to add it to Chrome. Re-run to update. No administrator rights needed.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest is very slow with the progress bar on PowerShell 5.1
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $Repo = 'icevita/pr-atlas'
  $Branch = if ($env:PR_ATLAS_BRANCH) { $env:PR_ATLAS_BRANCH } else { 'main' }
  $Dest = if ($env:PR_ATLAS_DIR) { $env:PR_ATLAS_DIR } else { Join-Path $HOME 'PR-Atlas' }

  $Tmp = Join-Path ([IO.Path]::GetTempPath()) ('pr-atlas-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $Tmp | Out-Null
  try {
    Write-Host "Downloading PR Atlas ($Repo@$Branch)..."
    $Zip = Join-Path $Tmp 'pr-atlas.zip'
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repo/archive/refs/heads/$Branch.zip" -OutFile $Zip
    Expand-Archive -Path $Zip -DestinationPath $Tmp
    $Src = Get-ChildItem -Directory $Tmp | Select-Object -First 1
    if (-not $Src -or -not (Test-Path -LiteralPath (Join-Path $Src.FullName 'manifest.json'))) { throw 'Download looks wrong (no manifest.json).' }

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
