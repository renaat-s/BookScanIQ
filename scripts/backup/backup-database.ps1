<#
Daily backup of the BookScanIQ database to this computer. Read-only: it never changes the database.

First time (asks for the database password, makes a first backup, then runs every day at 13:00 or when the PC next wakes):
  powershell -ExecutionPolicy Bypass -File .\backup-database.ps1 -Setup
To stop it:
  Unregister-ScheduledTask -TaskName "BookScanIQ database backup"

The password is stored encrypted by Windows and only works for this Windows user on this computer.
Backups contain customer data and connection keys: keep the folder off shared or synced drives.
#>
param(
  [switch]$Setup,
  [string]$Folder = (Join-Path $env:USERPROFILE 'BookScanIQ-backups'),
  [string]$DbHost = 'db.itullizxgdxbaysikafw.supabase.co',
  [int]$Port = 5432,
  [string]$Database = 'postgres',
  [string]$User = 'postgres',
  [string]$SslMode = 'require',
  [string]$PgBin = 'C:\Program Files\PostgreSQL\17\bin',
  [int]$KeepDays = 30
)
$ErrorActionPreference = 'Stop'
$passwordFile = Join-Path $Folder 'db-password.xml'
$log = Join-Path $Folder 'backup.log'
New-Item -ItemType Directory -Force $Folder | Out-Null

function Write-Log([string]$text) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $text"
  Write-Host $line
  Add-Content -Path $log -Value $line -Encoding utf8
}

if ($Setup) { Read-Host 'Database password (hidden)' -AsSecureString | Export-Clixml $passwordFile }
if (-not (Test-Path $passwordFile)) { Write-Log 'FAILED: run this once with -Setup first'; exit 1 }

$file = Join-Path $Folder "bookscaniq-daily-$(Get-Date -Format 'yyyyMMdd-HHmmss').backup"
$part = "$file.part"
$credential = New-Object System.Management.Automation.PSCredential('db', (Import-Clixml $passwordFile))
$env:PGPASSWORD = $credential.GetNetworkCredential().Password
# pg_dump reports progress and warnings on stderr; its exit code is what decides success.
$ErrorActionPreference = 'Continue'
try {
  & "$PgBin\pg_dump.exe" -Fc -w -f $part "host=$DbHost port=$Port dbname=$Database user=$User sslmode=$SslMode connect_timeout=30"
  $dumped = $LASTEXITCODE -eq 0
} finally { $env:PGPASSWORD = $null }

$tables = 0
if ($dumped) {
  $list = & "$PgBin\pg_restore.exe" -l $part
  if ($LASTEXITCODE -eq 0) { $tables = @($list | Where-Object { $_ -match 'TABLE DATA public ' }).Count }
}
if ($tables -eq 0) {
  if (Test-Path $part) { Remove-Item $part }
  Write-Log 'FAILED: no usable backup was made. Older backups were kept.'
  exit 1
}
Move-Item $part $file
Write-Log ("OK: {0} ({1} tables, {2:N2} MB)" -f (Split-Path $file -Leaf), $tables, ((Get-Item $file).Length / 1MB))

# Only this script's own files, and only after a good new backup.
Get-ChildItem $Folder -Filter 'bookscaniq-daily-*.backup' |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } |
  ForEach-Object { Remove-Item $_.FullName; Write-Log "Removed old backup $($_.Name)" }

if ($Setup) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Folder `"$Folder`""
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName 'BookScanIQ database backup' -Action $action -Settings $settings -Force `
    -Trigger (New-ScheduledTaskTrigger -Daily -At '13:00') | Out-Null
  Write-Log 'Daily backup switched on (13:00 every day).'
}
