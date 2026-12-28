# Sets the project up on a Windows PC and starts it. Safe to run again and again: finished steps are skipped.
#   START.cmd          keep the data
#   START.cmd -Fresh   throw the local data away and begin again with demo data
param([switch]$Fresh)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$root = (Get-Location).Path
$logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null
$status = Join-Path $logs 'status.txt'
Set-Content $status "started $(Get-Date -Format s)"

function Say($text, $color = 'Cyan') { Write-Host $text -ForegroundColor $color; Add-Content $status $text }
function Stop-With($text) { Say "STOPPED: $text" 'Red'; exit 1 }
# Through cmd: PowerShell 5 takes every line a program writes to stderr for an error of its own
function Run($name, $command, $dir = $root) {
  $log = Join-Path $logs "$name.log"
  Push-Location $dir
  try { cmd /c "$command > `"$log`" 2>&1"; $code = $LASTEXITCODE } finally { Pop-Location }
  if ($code -ne 0) {
    Get-Content $log -Tail 25 | Write-Host
    Stop-With "$name failed (logs\$name.log)"
  }
}
function Quiet($command) { cmd /c "$command >nul 2>&1"; return $LASTEXITCODE -eq 0 }
function In-Use($port) {
  foreach ($at in '127.0.0.1', '::1') {
    $ip = [Net.IPAddress]::Parse($at)
    $c = $null
    try { $c = New-Object Net.Sockets.TcpClient($ip.AddressFamily); if ($c.ConnectAsync($ip, $port).Wait(700) -and $c.Connected) { return $true } } catch { } finally { if ($c) { $c.Close() } }
  }
  return $false
}
function Is-Up($url) { try { return (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { return $false } }

# 1. Programs
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Stop-With 'Node.js is missing. Install Node 24 from https://nodejs.org, then start this again.' }
$node = (node -v).TrimStart('v')
$v = [version]($node -replace '-.*$', '')
$good = $v.Major -ge 26 -or ($v.Major -eq 24 -and $v -ge [version]'24.15.0') -or ($v.Major -eq 22 -and $v -ge [version]'22.22.3')
if (-not $good) { Stop-With "Node $node does not fit. Install the newest Node 24 from https://nodejs.org (with nvm: nvm install 24, nvm use 24), then start this again." }
Say "1/7 Node $node"
# Docker if it runs already, otherwise PostgreSQL and Redis straight from the folder .local. The first choice stays: the data is there
$mode = ''
if (Test-Path '.env') { $mode = "$((Get-Content '.env' | Where-Object { $_ -like 'DB_MODE=*' } | Select-Object -First 1))" -replace '^DB_MODE=', '' }
if (-not $mode) { if ((Get-Command docker -ErrorAction SilentlyContinue) -and (Quiet 'docker info')) { $mode = 'docker' } else { $mode = 'local' } }
if ($mode -eq 'docker' -and -not (Quiet 'docker info')) {
  $app = Join-Path "$env:ProgramFiles" 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $app) { Say '    Docker Desktop is being opened, please wait...'; Start-Process $app }
  for ($n = 0; $n -lt 48 -and -not (Quiet 'docker info'); $n++) { Start-Sleep 5 }
  if (-not (Quiet 'docker info')) { Stop-With 'Docker Desktop is not running. Open it, wait until it says "Engine running", then start this again. To go on without Docker, with new demo data, change DB_MODE in .env to local.' }
}
if ($mode -eq 'docker') { Say '2/7 Database: with Docker' } else { Say '2/7 Database: without Docker (folder .local)' }

# 2. Settings: ports that are free on this PC, and secrets of its own
if (-not (Test-Path '.env')) {
  $db = 5432; while (In-Use $db) { $db++ }
  $rd = 6379; while (In-Use $rd) { $rd++ }
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes); $key = [Convert]::ToBase64String($bytes)
  $rng.GetBytes($bytes); $jwt = [BitConverter]::ToString($bytes).Replace('-', '').ToLower()
  $text = [IO.File]::ReadAllText((Join-Path $root '.env.example'))
  $text = $text -replace '(?m)^JWT_SECRET=.*$', "JWT_SECRET=$jwt" -replace '(?m)^APP_ENCRYPTION_KEY=.*$', "APP_ENCRYPTION_KEY=$key"
  $text = $text.Replace('localhost:5432', "localhost:$db").Replace('localhost:6379', "localhost:$rd")
  $text += "`n# Ports of the database and Redis on this PC (docker-compose.yml)`nDB_PORT=$db`nREDIS_PORT=$rd`n# docker, or local: PostgreSQL and Redis from the folder .local`nDB_MODE=$mode`n"
  [IO.File]::WriteAllText((Join-Path $root '.env'), $text)
  Say "3/7 .env made (database port $db, Redis port $rd)"
} else {
  if (-not (Select-String -Path '.env' -Pattern '^DB_MODE=' -Quiet)) { [IO.File]::AppendAllText((Join-Path $root '.env'), "`nDB_MODE=$mode`n") }
  Say '3/7 .env is there'
}
# The backend and Docker read .env themselves. Only the table scripts need this one; PORT must not reach the web servers
$env:DATABASE_OWNER_URL = (Get-Content '.env' | Where-Object { $_ -like 'DATABASE_OWNER_URL=*' } | Select-Object -First 1) -replace '^DATABASE_OWNER_URL=', ''
$env:NG_CLI_ANALYTICS = 'false'

# 3. Packages: again only when the list of packages has changed
function Packages($name, $dir) {
  $mark = Join-Path $dir 'node_modules\.installed'
  $want = (Get-FileHash (Join-Path $dir 'package-lock.json')).Hash
  if ((Test-Path $mark) -and (Get-Content $mark) -eq $want) { return }
  Say "    $name packages are being installed (a few minutes the first time)..."
  Run "install-$name" 'npm ci --no-fund --no-audit' $dir
  Set-Content $mark $want
}
& (Join-Path $PSScriptRoot 'stop.ps1') -AppsOnly
Packages 'backend' $root
Packages 'frontend' (Join-Path $root 'apps\web')
Say '4/7 Packages are installed'

# 4. Database
if ($mode -eq 'docker') {
  Run 'database' 'docker compose up -d'
  for ($n = 0; $n -lt 40 -and -not (Quiet 'docker compose exec -T postgres pg_isready -h 127.0.0.1 -U postgres'); $n++) { Start-Sleep 2 }
} else {
  Say '    Database is being started (the first time it is downloaded)...'
  Run 'database' 'node scripts/local-db.js start'
}
Run 'migrate' 'npm run db:migrate'
$count = cmd /c 'node scripts/local-db.js orgs 2>nul'
if ($Fresh -or "$count".Trim() -eq '0') {
  Run 'seed' 'npm run db:seed'
  Run 'flush' 'node scripts/local-db.js flush'
  Say '5/7 Database is ready, with demo data'
} else { Say '5/7 Database is ready, your data is kept' }

# 5. Backend and the three apps, each with its own log
foreach ($p in 3000, 4200, 4300, 4400) {
  if (In-Use $p) {
    $owner = try { (Get-Process -Id (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction Stop)[0].OwningProcess).ProcessName } catch { 'another program' }
    Stop-With "Port $p is used by $owner. Close it, then start this again."
  }
}
$ids = @()
function Launch($name, $command, $dir) {
  $log = Join-Path $logs "$name.log"
  $p = Start-Process cmd -ArgumentList "/c $command > `"$log`" 2>&1" -WorkingDirectory $dir -WindowStyle Hidden -PassThru
  $script:ids += $p.Id
}
function Wait-For($name, $url) {
  for ($n = 0; $n -lt 90; $n++) { if (Is-Up $url) { return }; Start-Sleep 2 }
  Get-Content (Join-Path $logs "$name.log") -Tail 25 | Write-Host
  Stop-With "$name did not start (logs\$name.log)"
}
Launch 'api' 'npm run api:dev' $root
Set-Content (Join-Path $logs 'running.txt') $ids
Wait-For 'api' 'http://localhost:3000/api/v1/health'
Say '6/7 Backend is running'
foreach ($a in 'customer', 'vendor', 'staff') { Launch $a "npm run start:$a" (Join-Path $root 'apps\web') }
Set-Content (Join-Path $logs 'running.txt') $ids
Wait-For 'customer' 'http://localhost:4200'
Wait-For 'vendor' 'http://localhost:4300'
Wait-For 'staff' 'http://localhost:4400'
Say '7/7 READY' 'Green'
Write-Host @'

  Customer : http://localhost:4200    login 9800000001
  Vendor   : http://localhost:4300    login 9100000001
  Office   : http://localhost:4400    HQ 9000000001, branch admin 9000000011, executive 9000000012

  The login code is shown on the login page. STOP.cmd stops everything.
'@
foreach ($p in 4200, 4300, 4400) { Start-Process "http://localhost:$p" }
