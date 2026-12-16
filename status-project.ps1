<#
.SYNOPSIS
  status-project.ps1 - Status monitor for Federated Learning Orchestrator.
.DESCRIPTION
  Checks process liveness, listening ports, health endpoints, worker registration,
  and displays latest error logs if any service is down or degraded.
#>

[CmdletBinding()]
param()

$ProjectRoot = $PSScriptRoot
Set-Location -LiteralPath $ProjectRoot

$RuntimeDir = Join-Path $ProjectRoot ".runtime"
$LogsDir    = Join-Path $RuntimeDir "logs"
$PidsFile   = Join-Path $RuntimeDir "pids.json"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Federated Learning Orchestrator - Service Status" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

function Get-TrackedPids {
  if (Test-Path -LiteralPath $PidsFile) {
    try {
      $json = Get-Content -LiteralPath $PidsFile -Raw
      if ($json) { return ($json | ConvertFrom-Json -AsHashtable) }
    } catch {}
  }
  return @{}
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

$tracked = Get-TrackedPids

# ── 1. Check Infrastructure ──────────────────────────────────────────────────
Write-Host "`nInfrastructure Containers:" -ForegroundColor Yellow

$pgOwner = Get-PortOwner 55432
$rdOwner = Get-PortOwner 6379

$pgStatus = if ($pgOwner) { "ONLINE (Port 55432, PID $pgOwner)" } else { "OFFLINE" }
$rdStatus = if ($rdOwner) { "ONLINE (Port 6379, PID $rdOwner)" } else { "OFFLINE" }

$pgColor = if ($pgOwner) { "Green" } else { "Red" }
$rdColor = if ($rdOwner) { "Green" } else { "Red" }

Write-Host "  • PostgreSQL (Docker) : $pgStatus" -ForegroundColor $pgColor
Write-Host "  • Redis (Docker)      : $rdStatus" -ForegroundColor $rdColor

# ── 2. Check Application Services ────────────────────────────────────────────
Write-Host "`nApplication Services:" -ForegroundColor Yellow

$services = @(
  @{ Name = "API"; Port = 3000; LogFile = Join-Path $LogsDir "api.log"; ErrFile = Join-Path $LogsDir "api_err.log" },
  @{ Name = "Worker"; Port = $null; LogFile = Join-Path $LogsDir "worker.log"; ErrFile = Join-Path $LogsDir "worker_err.log" },
  @{ Name = "FL-Service"; Port = 8000; LogFile = Join-Path $LogsDir "fl-service.log"; ErrFile = Join-Path $LogsDir "fl-service_err.log" },
  @{ Name = "Dashboard"; Port = 5173; LogFile = Join-Path $LogsDir "dashboard.log"; ErrFile = Join-Path $LogsDir "dashboard_err.log" }
)

foreach ($svc in $services) {
  $name = $svc.Name
  $pidNum = $tracked[$name]
  $portOwner = if ($svc.Port) { Get-PortOwner $svc.Port } else { $null }

  # If tracked PID has spawned child workers (e.g. cmd.exe -> node.exe or uvicorn), find active descendant
  $activePid = $null
  if ($pidNum -and (Is-ProcessAlive $pidNum)) {
    $activePid = $pidNum
  } elseif ($pidNum) {
    # Check if a child process was spawned by the tracked launcher
    try {
      $child = Get-CimInstance Win32_Process -Filter "ParentProcessId = $pidNum" -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($child) { $activePid = $child.ProcessId }
    } catch {}
  }

  # For worker, also check active Redis worker registry if available
  if ($name -eq "Worker" -and -not $activePid) {
    try {
      $workerReg = Invoke-RestMethod -Uri "http://localhost:3000/workers" -Method Get -TimeoutSec 2 -ErrorAction SilentlyContinue
      if ($workerReg -and $workerReg.online_count -gt 0) {
        $firstWorker = $workerReg.online_workers[0]
        if ($firstWorker -and (Is-ProcessAlive $firstWorker.pid)) {
          $activePid = $firstWorker.pid
        }
      }
    } catch {}
  }

  $isRunning = ($null -ne $activePid) -or ($null -ne $portOwner)
  $displayPid = if ($portOwner) { $portOwner } elseif ($activePid) { $activePid } else { $pidNum }

  if ($isRunning) {
    $portInfo = if ($svc.Port) { " | Port: $($svc.Port)" } else { "" }
    Write-Host "  • $name : RUNNING (PID: $displayPid$portInfo)" -ForegroundColor Green
  } else {
    Write-Host "  • $name : STOPPED / NOT FOUND" -ForegroundColor Red
    if (Test-Path -LiteralPath $svc.ErrFile) {
      $errs = Get-Content -LiteralPath $svc.ErrFile -Tail 5 -ErrorAction SilentlyContinue
      if ($errs) {
        Write-Host "    [Latest Error Logs]:" -ForegroundColor DarkYellow
        $errs | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
      }
    }
  }
}

# ── 3. Health & Registration Details ─────────────────────────────────────────
Write-Host "`nHealth Endpoints & Worker Presence:" -ForegroundColor Yellow

# API Health
try {
  $apiRes = Invoke-RestMethod -Uri "http://localhost:3000/health" -Method Get -TimeoutSec 2 -ErrorAction Stop
  Write-Host "  • API Health        : $($apiRes.status) (Postgres: $($apiRes.postgresql), Redis: $($apiRes.redis), Workers: $($apiRes.workers))" -ForegroundColor Green
} catch {
  Write-Host "  • API Health        : UNREACHABLE" -ForegroundColor Red
}

# FL Service Health
try {
  $flRes = Invoke-RestMethod -Uri "http://127.0.0.1:8000/health" -Method Get -TimeoutSec 2 -ErrorAction Stop
  Write-Host "  • FL Service Health : OK (Dataset: $($flRes.dataset))" -ForegroundColor Green
} catch {
  Write-Host "  • FL Service Health : UNREACHABLE" -ForegroundColor Red
}

# Workers Count via API
try {
  $wrkRes = Invoke-RestMethod -Uri "http://localhost:3000/workers" -Method Get -TimeoutSec 2 -ErrorAction Stop
  Write-Host "  • Worker Registry   : $($wrkRes.online_count) online worker(s) active" -ForegroundColor Green
} catch {
  Write-Host "  • Worker Registry   : UNREACHABLE" -ForegroundColor Red
}

Write-Host "`nRuntime Logs: $LogsDir" -ForegroundColor DarkGray
