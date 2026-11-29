# Start a project-scoped Oracle MySQL instance using the installed server binaries.
param([string]$MySQLDirectory = 'C:\Program Files\MySQL\MySQL Server 8.0')
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$instance = Join-Path $project '.local\mysql'
$data = Join-Path $instance 'data'
$config = Join-Path $instance 'my.ini'
$envFile = Join-Path $project '.env'
$bootstrap = Join-Path $instance 'first-start.sql'
$admin = Join-Path $instance 'admin.cnf'
$daemon = Join-Path $MySQLDirectory 'bin\mysqld.exe'
if (!(Test-Path -LiteralPath $daemon)) { throw "MySQL Server executable missing at $daemon." }
if (!(Test-Path -LiteralPath $config)) {
  if (Test-Path -LiteralPath $envFile) { throw 'An existing .env selects a database. Use npm run db:init with that connection.' }
  if (Get-NetTCPConnection -State Listen -LocalPort 33316 -ErrorAction SilentlyContinue) { throw 'Project database port 33316 is in use.' }
  New-Item -ItemType Directory -Path $instance -Force | Out-Null
  $appPassword = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  $adminPassword = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  @"
[client]
user=root
host=127.0.0.1
port=33316
password=$adminPassword
"@ | Set-Content -LiteralPath $admin -Encoding ascii
  @"
MYSQL_HOST=127.0.0.1
MYSQL_PORT=33316
MYSQL_DATABASE=hajj_atlas
MYSQL_USER=hajj_app
MYSQL_PASSWORD=$appPassword
"@ | Set-Content -LiteralPath $envFile -Encoding ascii
  @"
ALTER USER 'root'@'localhost' IDENTIFIED BY '$adminPassword';
CREATE DATABASE IF NOT EXISTS hajj_atlas CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'hajj_app'@'localhost' IDENTIFIED BY '$appPassword';
GRANT ALL PRIVILEGES ON hajj_atlas.* TO 'hajj_app'@'localhost';
"@ | Set-Content -LiteralPath $bootstrap -Encoding ascii
  $windowsUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  foreach ($private in @($admin,$envFile,$bootstrap)) {
    & icacls $private /inheritance:r /grant:r ("${windowsUser}:(F)") | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Unable to protect the local credential files.' }
  }
  @"
[mysqld]
basedir="$($MySQLDirectory.Replace('\','/'))"
datadir="$($data.Replace('\','/'))"
port=33316
bind-address=127.0.0.1
mysqlx=OFF
skip-log-bin
"@ | Set-Content -LiteralPath $config -Encoding ascii
}
$quotedConfig = '--defaults-file="' + $config + '"'
if ((Test-Path -LiteralPath (Join-Path $data 'mysql')) -eq $false) {
  & $daemon "--defaults-file=$config" --initialize-insecure
  if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the private MySQL data directory.' }
}
if (!(Get-NetTCPConnection -State Listen -LocalPort 33316 -ErrorAction SilentlyContinue)) {
  $arguments = @($quotedConfig)
  if (Test-Path -LiteralPath $bootstrap) { $arguments += '--init-file="' + $bootstrap + '"' }
  $process = Start-Process -FilePath $daemon -ArgumentList $arguments -WindowStyle Hidden -PassThru
}
$client = Join-Path $MySQLDirectory 'bin\mysql.exe'
for ($attempt=0; $attempt -lt 60; $attempt++) {
  if ($process -and $process.HasExited) { throw "MySQL exited. See the error log in $data." }
  $ErrorActionPreference = 'Continue'
  & $client "--defaults-file=$admin" --connect-timeout=1 -e 'SELECT 1' 2>$null | Out-Null
  $ready = $LASTEXITCODE -eq 0
  $ErrorActionPreference = 'Stop'
  if ($ready) { break }
  Start-Sleep -Milliseconds 500
}
if (!$ready) { throw 'MySQL did not become ready.' }
if (Test-Path -LiteralPath $bootstrap) { Remove-Item -LiteralPath $bootstrap }
Write-Output 'Project MySQL is listening on 127.0.0.1:33316. Database: hajj_atlas. Application user: hajj_app.'
