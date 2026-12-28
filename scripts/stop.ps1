# Stops what start.ps1 started. The data stays.
param([switch]$AppsOnly)
Set-Location (Join-Path $PSScriptRoot '..')
if (Test-Path 'logs\running.txt') {
  foreach ($id in Get-Content 'logs\running.txt') {
    # Only our own: after a restart of the PC the number may belong to another program
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -eq 'cmd') { cmd /c "taskkill /PID $id /T /F >nul 2>&1" }
  }
  Remove-Item 'logs\running.txt'
}
if (-not $AppsOnly) {
  if ((Test-Path '.env') -and (Select-String -Path '.env' -Pattern '^DB_MODE=local' -Quiet)) { cmd /c 'node scripts/local-db.js stop >nul 2>&1' }
  else { cmd /c 'docker compose stop >nul 2>&1' }
  Write-Host 'Stopped. Your data is kept. START.cmd starts everything again.' -ForegroundColor Green
}

