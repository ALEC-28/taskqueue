<#
.SYNOPSIS
  start-project.ps1 - One-click background launcher for Federated Learning Orchestrator.
.DESCRIPTION
  Verifies Docker infrastructure, checks ports, launches background processes with redirected logs,
  tracks process IDs in .runtime/, verifies readiness endpoints, and opens the dashboard.
#>

[CmdletBinding()]
param(
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Continue'
$ProjectRoot = $PSScriptRoot
Set-Location -LiteralPath $ProjectRoot

$RuntimeDir = Join-Path $ProjectRoot ".runtime"
$LogsDir    = Join-Path $RuntimeDir "logs"
$PidsFile   = Join-Path $RuntimeDir "pids.json"

if (-not (Test-Path -LiteralPath $LogsDir)) {
  New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Starting Federated Learning Orchestrator Project" -ForegroundColor Cyan
Write-Host "  Project root: $ProjectRoot" -ForegroundColor DarkGray
Write-Host "==========================================================" -ForegroundColor Cyan

# ── 1. Check Docker & Container Prerequisites ────────────────────────────────
Write-Host "`n[1/4] Checking Docker infrastructure..." -ForegroundColor Yellow

$dockerOk = $false
try {
  $dockerInfo = docker info 2>&1
  if ($LASTEXITCODE -eq 0) {
    $dockerOk = $true
  }
} catch {}

if (-not $dockerOk) {
  Write-Host "[ERROR] Docker Desktop engine is not reachable!" -ForegroundColor Red
  Write-Host "Please start Docker Desktop manually, wait until it is ready, and re-run this script." -ForegroundColor Red
  exit 1
}

# Verify Redis and Postgres connectivity
$redisListening = $false
$postgresListening = $false

try {
  $pgTest = Test-NetConnection -ComputerName 127.0.0.1 -Port 55432 -WarningAction SilentlyContinue
  $postgresListening = $pgTest.TcpTestSucceeded
} catch {}

try {
  $rdTest = Test-NetConnection -ComputerName 127.0.0.1 -Port 6379 -WarningAction SilentlyContinue
  $redisListening = $rdTest.TcpTestSucceeded
} catch {}

if (-not $postgresListening -or -not $redisListening) {
  Write-Host "[WARNING] PostgreSQL (55432) or Redis (6379) port check failed." -ForegroundColor Yellow
  Write-Host "Checking docker container statuses..." -ForegroundColor DarkGray
  $containers = docker ps --format '{{.Names}}: {{.Status}}' 2>&1
  Write-Host ($containers -join "`n") -ForegroundColor DarkGray
  if (-not $postgresListening -or -not $redisListening) {
    Write-Host "[ERROR] PostgreSQL container on 55432 or Redis container on 6379 is not ready." -ForegroundColor Red
    Write-Host "Please verify Docker Desktop and start containers (docker compose up -d) if needed." -ForegroundColor Red
    exit 1
  }
}

Write-Host "  [OK] Docker Engine is reachable" -ForegroundColor Green
Write-Host "  [OK] PostgreSQL is reachable on 127.0.0.1:55432" -ForegroundColor Green
Write-Host "  [OK] Redis is reachable on 127.0.0.1:6379" -ForegroundColor Green

# ── 2. Helper Functions for Process Management ───────────────────────────────
function Get-TrackedPids {
  if (Test-Path -LiteralPath $PidsFile) {
    try {
      $json = Get-Content -LiteralPath $PidsFile -Raw
      if ($json) { return ($json | ConvertFrom-Json -AsHashtable) }
    } catch {}
  }
  return @{}
}

function Save-TrackedPids($pidsMap) {
  $pidsMap | ConvertTo-Json -Compress | Set-Content -LiteralPath $PidsFile -Force
}

function Is-ProcessAlive($pidNum) {
  if (-not $pidNum) { return $false }
  try {
    $p = Get-Process -Id $pidNum -ErrorAction SilentlyContinue
    return ($null -ne $p -and -not $p.HasExited)
  } catch {
    return $false
  }
}

function Get-PortOwner($port) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { return $conn.OwningProcess }
  } catch {}
  return $null
}

# ── 3. Start Background Application Services ─────────────────────────────────
Write-Host "`n[2/4] Starting background application services..." -ForegroundColor Yellow

$tracked = Get-TrackedPids

$services = @(
  @{
    Name = "API"
    Port = 3000
    WorkDir = Join-Path $ProjectRoot "api"
    Command = "cmd.exe /c npm run dev > ..\.runtime\logs\api.log 2> ..\.runtime\logs\api_err.log"
    LogFile = Join-Path $LogsDir "api.log"
  },
  @{
    Name = "Worker"
    Port = $null
    WorkDir = Join-Path $ProjectRoot "worker"
    Command = "cmd.exe /c node index.js > ..\.runtime\logs\worker.log 2> ..\.runtime\logs\worker_err.log"
    LogFile = Join-Path $LogsDir "worker.log"
  },
  @{
    Name = "FL-Service"
    Port = 8000
    WorkDir = Join-Path $ProjectRoot "fl-service"
    Command = "cmd.exe /c python -m uvicorn service:app --host 127.0.0.1 --port 8000 > ..\.runtime\logs\fl-service.log 2> ..\.runtime\logs\fl-service_err.log"
    LogFile = Join-Path $LogsDir "fl-service.log"
  },
  @{
    Name = "Dashboard"
    Port = 5173
    WorkDir = Join-Path $ProjectRoot "dashboard"
    Command = "cmd.exe /c npm run dev > ..\.runtime\logs\dashboard.log 2> ..\.runtime\logs\dashboard_err.log"
    LogFile = Join-Path $LogsDir "dashboard.log"
  }
)

$statusSummary = @{}

foreach ($svc in $services) {
  $name = $svc.Name
  $existingPid = $tracked[$name]
  $alreadyRunning = $false

  if ($existingPid -and (Is-ProcessAlive $existingPid)) {
    $alreadyRunning = $true
  } elseif ($svc.Port) {
    $owner = Get-PortOwner $svc.Port
    if ($owner) {
      $alreadyRunning = $true
      $tracked[$name] = $owner
    }
  }

  if ($alreadyRunning) {
    Write-Host "  → $name is ALREADY RUNNING (PID: $($tracked[$name]))" -ForegroundColor Cyan
    $statusSummary[$name] = "ALREADY RUNNING"
    continue
  }

  # Clean old log file
  if (Test-Path -LiteralPath $svc.LogFile) {
    Clear-Content -LiteralPath $svc.LogFile -ErrorAction SilentlyContinue
  }

  try {
    $wmiProc = [wmiclass]'Win32_Process'
    $res = $wmiProc.Create($svc.Command, $svc.WorkDir)

    if ($res.ReturnValue -eq 0 -and $res.ProcessId) {
      $tracked[$name] = $res.ProcessId
      Write-Host "  [OK] Launched $name (PID: $($res.ProcessId))" -ForegroundColor Green
      $statusSummary[$name] = "RUNNING"
    } else {
      Write-Host "  [FAIL] $name failed to start! Return code: $($res.ReturnValue)" -ForegroundColor Red
      $statusSummary[$name] = "FAILED"
    }
  } catch {
    Write-Host "  [FAIL] Error launching $($name): $($_.Exception.Message)" -ForegroundColor Red
    $statusSummary[$name] = "FAILED"
  }
}

Save-TrackedPids $tracked

# ── 4. Readiness Checks ──────────────────────────────────────────────────────
Write-Host "`n[3/4] Running readiness checks..." -ForegroundColor Yellow

function Wait-Endpoint($name, $url, $maxSeconds = 15) {
  $start = [DateTime]::UtcNow
  while (([DateTime]::UtcNow - $start).TotalSeconds -lt $maxSeconds) {
    try {
      $resp = Invoke-RestMethod -Uri $url -Method Get -TimeoutSec 2 -ErrorAction Stop
      return $resp
    } catch {
      Start-Sleep -Milliseconds 800
    }
  }
  return $null
}

# Check API
$apiHealth = Wait-Endpoint "API" "http://localhost:3000/health" 15
if ($apiHealth) {
  Write-Host "  [OK] API is Healthy (http://localhost:3000/health)" -ForegroundColor Green
} else {
  Write-Host "  [WARN] API readiness timed out. Inspect .runtime/logs/api.log" -ForegroundColor Yellow
}

# Check FL Service
$flHealth = Wait-Endpoint "FL-Service" "http://127.0.0.1:8000/health" 15
if ($flHealth) {
  Write-Host "  [OK] FL Service is Healthy (http://127.0.0.1:8000/health)" -ForegroundColor Green
} else {
  Write-Host "  [WARN] FL Service readiness timed out. Inspect .runtime/logs/fl-service.log" -ForegroundColor Yellow
}

# Check Worker Presence via API
$workerOnline = $false
try {
  $workersResp = Wait-Endpoint "Workers" "http://localhost:3000/workers" 10
  if ($workersResp -and $workersResp.online_count -gt 0) {
    $workerOnline = $true
    Write-Host "  [OK] Worker is Registered (Online workers: $($workersResp.online_count))" -ForegroundColor Green
  }
} catch {}

if (-not $workerOnline) {
  Write-Host "  [WARN] Worker presence not yet detected in API. Check .runtime/logs/worker.log" -ForegroundColor Yellow
}

# Check Dashboard
$dashboardReady = $false
$dashCheckStart = [DateTime]::UtcNow
while (([DateTime]::UtcNow - $dashCheckStart).TotalSeconds -lt 15) {
  $dashOwner = Get-PortOwner 5173
  if ($dashCheckStart -and $dashOwner) {
    $dashboardReady = $true
    break
  }
  Start-Sleep -Milliseconds 600
}

if ($dashboardReady) {
  Write-Host "  [OK] Dashboard is listening on http://localhost:5173" -ForegroundColor Green
} else {
  Write-Host "  [WARN] Dashboard port 5173 not detected. Check .runtime/logs/dashboard.log" -ForegroundColor Yellow
}

# ── Summary & Browser Launch ─────────────────────────────────────────────────
Write-Host "`n[4/4] Startup Summary:" -ForegroundColor Cyan
foreach ($k in $statusSummary.Keys) {
  $col = if ($statusSummary[$k] -eq "RUNNING" -or $statusSummary[$k] -eq "ALREADY RUNNING") { "Green" } else { "Red" }
  Write-Host "  • $k : $($statusSummary[$k])" -ForegroundColor $col
}
Write-Host "  Logs directory: $LogsDir" -ForegroundColor DarkGray

if ($dashboardReady -and -not $NoBrowser) {
  Write-Host "`nOpening Dashboard: http://localhost:5173" -ForegroundColor Cyan
  Start-Process "http://localhost:5173"
}
