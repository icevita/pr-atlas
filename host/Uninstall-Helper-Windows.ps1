# Removes the PR Atlas helper registration on Windows.
# Run: powershell -NoProfile -ExecutionPolicy Bypass -File "C:\path\to\pr-atlas\host\Uninstall-Helper-Windows.ps1"
$HostName = 'com.pratlas.claude'
foreach ($k in 'Software\Google\Chrome', 'Software\Chromium', 'Software\Microsoft\Edge', 'Software\BraveSoftware\Brave-Browser', 'Software\Vivaldi') {
  try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree("$k\NativeMessagingHosts\$HostName", $false) } catch { }
}
$App = Join-Path $env:LOCALAPPDATA 'PR-Atlas'
Get-ChildItem -Force -ErrorAction SilentlyContinue $App | Where-Object { $_.Name -ne 'Cache' } | Remove-Item -Recurse -Force
Write-Host "Removed the helper. Cached checkouts are in $App\Cache (delete it to free space)."
