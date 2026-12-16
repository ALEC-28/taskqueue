<#
.SYNOPSIS
  stop-project.ps1 - Clean shutdown script for Federated Learning Orchestrator.
.DESCRIPTION
  Safely stops application processes started and tracked by start-project.ps1,
  including child processes (Node, Vite, Uvicorn, npm), cleans up PID records,
  and leaves Docker Desktop, PostgreSQL, and Redis containers running undisturbed.
#>

[CmdletBinding()]
param()

$ProjectRoot = $PSScriptRoot
Set-Location -LiteralPath $ProjectRoot

$RuntimeDir = Join-Path $ProjectRoot ".runtime"
$PidsFile   = Join-Path $RuntimeDir "pids.json"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Stopping Federated Learning Orchestrator Services" -ForegroundColor Cyan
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

function Stop-ProcessTree($rootPid) {
  if (-not $rootPid) { return }
  try {
    $proc = Get-Process -Id $rootPid -ErrorAction SilentlyContinue
    if ($null -eq $proc -or $proc.HasExited) { return }

    # Stop child processes using WMI query
    try {
      $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $rootPid" -ErrorAction SilentlyContinue
      foreach ($child in $children) {
        Stop-ProcessTree $child.ProcessId
      }
    } catch {}

    # Stop the root process itself
    Stop-Process -Id $rootPid -Force -ErrorAction SilentlyContinue
  } catch {}
}

function Get-PortOwner($port) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { return $conn.OwningProcess }
  } catch {}
  return $null
}

$tracked = Get-TrackedPids

# Define application port associations to verify clean release
$appPorts = @{
  "API"        = 3000
  "FL-Service" = 8000
  "Dashboard"  = 5173
}

# ── 1. Stop Tracked Processes ────────────────────────────────────────────────
foreach ($name in $tracked.Keys) {
  $pidNum = $tracked[$name]
  if ($pidNum) {
    try {
      $p = Get-Process -Id $pidNum -ErrorAction SilentlyContinue
      if ($p -and -not $p.HasExited) {
        Write-Host "  Stopping $name (PID: $pidNum and child processes)..." -ForegroundColor Yellow
        Stop-ProcessTree $pidNum
        Write-Host "  [OK] $name stopped" -ForegroundColor Green
      } else {
        Write-Host "  • $name (PID: $pidNum) is already stopped" -ForegroundColor DarkGray
      }
    } catch {
      Write-Host "  • $name (PID: $pidNum) could not be queried or already terminated" -ForegroundColor DarkGray
    }
  }
}

# ── 2. Check and Clear Occupied Application Ports (Targeted) ──────────────────
# If an npm/vite child process stayed alive on port 3000, 8000, or 5173:
foreach ($appName in $appPorts.Keys) {
  $port = $appPorts[$appName]
  $ownerPid = Get-PortOwner $port
  if ($ownerPid) {
    # Check process name to avoid killing unrelated apps
    $procObj = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
    if ($procObj -and ($procObj.ProcessName -in @('node', 'python', 'cmd'))) {
      Write-Host "  Stopping leftover $appName process on port $port (PID: $ownerPid)..." -ForegroundColor Yellow
      Stop-ProcessTree $ownerPid
      Write-Host "  ✓ Port $port cleared" -ForegroundColor Green
    }
  }
}

# Remove or clear pids.json
if (Test-Path -LiteralPath $PidsFile) {
  Remove-Item -LiteralPath $PidsFile -Force -ErrorAction SilentlyContinue
}

Write-Host "`nShutdown Complete." -ForegroundColor Cyan
Write-Host "  ✓ Application services stopped" -ForegroundColor Green
Write-Host "  ✓ Docker containers (PostgreSQL & Redis) preserved and running" -ForegroundColor Green
