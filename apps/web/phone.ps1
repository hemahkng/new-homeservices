# Builds the customer, vendor or office (staff) app on Windows and puts it on the phone that hangs on the USB cable.
#   powershell -ExecutionPolicy Bypass -File phone.ps1 customer
#   powershell -ExecutionPolicy Bypass -File phone.ps1 vendor https://api.example.in
# Without an address the phone talks through the cable to the API on this computer (npm run api:dev).
param([ValidateSet('customer', 'vendor', 'staff')][string]$App = 'customer', [string]$Api = 'http://localhost:3000')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Stop-With($text) { Write-Host "`n$text" -ForegroundColor Red; exit 1 }
function Run { param([string]$File, [string[]]$With) & $File @With; if ($LASTEXITCODE -ne 0) { Stop-With "Failed: $File $With" } }

$node = 0
try { $node = [int]((node -v) -replace '^v(\d+).*', '$1') } catch { }
if ($node -lt 24) { Stop-With "Node 24 or newer is needed (found: $node). Install it from nodejs.org, or: nvm install 24; nvm use 24" }

if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = $env:ANDROID_SDK_ROOT }
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (-not (Test-Path $env:ANDROID_HOME)) { Stop-With 'Android SDK not found. In Android Studio: Settings > Languages & Frameworks > Android SDK. Then set ANDROID_HOME to that folder.' }
foreach ($jbr in "$env:ProgramFiles\Android\Android Studio\jbr", "$env:LOCALAPPDATA\Programs\Android Studio\jbr") { if (Test-Path $jbr) { $env:JAVA_HOME = $jbr; break } }
if (-not $env:JAVA_HOME) { Stop-With 'Android Studio''s Java was not found. Set JAVA_HOME to the "jbr" folder inside Android Studio.' }

if (-not (Test-Path node_modules)) { Run npm.cmd @('ci') }
Run node @('native.mjs', $App, 'android', $Api)
if (-not (Test-Path "projects\$App\android\app\google-services.json")) { Write-Host 'No google-services.json yet: the app works, but gets no push messages.' -ForegroundColor Yellow }

Push-Location "projects\$App\android"
try { Run .\gradlew.bat @('assembleDebug') } finally { Pop-Location }
$apk = "projects\$App\android\app\build\outputs\apk\debug\app-debug.apk"
Write-Host "`nReady: $PSScriptRoot\$apk" -ForegroundColor Green

$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
if (-not (Test-Path $adb)) { Stop-With 'adb is missing: install "Android SDK Platform-Tools" in Android Studio.' }
$phones = @(& $adb devices | Select-String "`tdevice$")
if ($phones.Count -eq 0) { Write-Host 'No phone found. On the phone: Settings > Developer options > USB debugging on, connect the cable, say Allow. Then start this again.' -ForegroundColor Yellow; exit 0 }
Run $adb @('install', '-r', $apk)
if ($Api -like 'http://localhost*') { Run $adb @('reverse', 'tcp:3000', 'tcp:3000') }
$id = [regex]::Match((Get-Content "projects\$App\capacitor.config.ts" -Raw), "appId: '([^']+)'").Groups[1].Value
Run $adb @('shell', 'monkey', '-p', $id, '-c', 'android.intent.category.LAUNCHER', '1')
Write-Host 'The app is on the phone.' -ForegroundColor Green
