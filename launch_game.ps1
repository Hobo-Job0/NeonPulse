# NEON PULSE 2 // WEBCAM EDITION Silent App Launcher & Auto-Shutdown Supervisor
# Runs hidden behind the standalone game window and cleanly terminates both the
# Node game server and MediaPipe + cvzone Python webcam bridge when closed via X.

$ErrorActionPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$BridgeLog = Join-Path $Root '.neon_pulse_bridge.log'
$ServerLog = Join-Path $Root '.neon_pulse_server.log'
$ProfileDir = Join-Path $Root '.app-profile'

$bridgeProc = $null
$serverProc = $null

function Stop-ManagedProcess($proc) {
    if ($null -eq $proc) { return }
    try {
        if (-not $proc.HasExited) {
            # Graceful tree cleanup on Windows (equivalent to Ctrl+C / closing console)
            taskkill /PID $proc.Id /T /F 2>$null | Out-Null
            if (-not $proc.HasExited) {
                Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            }
        }
    } catch { }
}

try {
    # 1. Verify Node.js exists
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show(
            "Node.js is required to run NEON PULSE.`nDownload it from https://nodejs.org/ and try again.",
            "NEON PULSE // Missing Node.js",
            'OK',
            'Error'
        ) | Out-Null
        exit 1
    }

    # 2. Start MediaPipe + cvzone 2-Hand Webcam Python Bridge silently (hidden window)
    $webcamVenvPy = Join-Path $Root '.venv-webcam\Scripts\python.exe'
    $venvPy = Join-Path $Root '.venv\Scripts\python.exe'
    $bridgeScript = Join-Path $Root 'bridge\webcam_bridge.py'
    $pyExe = $null
    if (Test-Path $webcamVenvPy) {
        $pyExe = $webcamVenvPy
    } elseif (Test-Path $venvPy) {
        $pyExe = $venvPy
    } else {
        $sysPy = Get-Command python -ErrorAction SilentlyContinue
        if ($sysPy) { $pyExe = $sysPy.Source }
    }

    if ($pyExe -and (Test-Path $bridgeScript)) {
        $env:PYTHONUTF8 = '1'
        $bridgeProc = Start-Process -FilePath $pyExe `
            -ArgumentList "`"$bridgeScript`"" `
            -WorkingDirectory $Root `
            -WindowStyle Hidden `
            -RedirectStandardOutput $BridgeLog `
            -RedirectStandardError (Join-Path $Root '.neon_pulse_bridge.err.log') `
            -PassThru
    }

    # 3. Start local Node game server silently (hidden window)
    $serverScript = Join-Path $Root 'server.mjs'
    $serverProc = Start-Process -FilePath $nodeCmd.Source `
        -ArgumentList "`"$serverScript`"" `
        -WorkingDirectory $Root `
        -WindowStyle Hidden `
        -RedirectStandardOutput $ServerLog `
        -RedirectStandardError (Join-Path $Root '.neon_pulse_server.err.log') `
        -PassThru

    # Wait until http://127.0.0.1:3000 responds (max ~6 seconds)
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 200
        try {
            $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/' -UseBasicParsing -TimeoutSec 1
            if ($resp.StatusCode -eq 200) {
                $ready = $true
                break
            }
        } catch { }
    }

    # 4. Find Edge or Chrome and launch in isolated standalone --app window
    $browserCandidates = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "${env:ProgramFiles}\Microsoft\Edge\Application\msedge.exe",
        "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
    )
    $appBrowser = $browserCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

    if ($appBrowser) {
        if (-not (Test-Path $ProfileDir)) {
            New-Item -ItemType Directory -Path $ProfileDir -Force | Out-Null
        }

        $appArgs = @(
            "--user-data-dir=`"$ProfileDir`"",
            "--app=http://localhost:3000",
            "--start-maximized",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-mode",
            "--disable-features=msEdgeSidebarV2"
        )

        # Dedicated --user-data-dir ensures this browser process stays alive for the
        # exact lifetime of the NEON PULSE window, even if Edge/Chrome is already open.
        $appProc = Start-Process -FilePath $appBrowser -ArgumentList $appArgs -PassThru
        $appProc.WaitForExit()
    } else {
        # Fallback if neither Edge nor Chrome is installed
        Start-Process 'http://localhost:3000'
        if ($serverProc) { $serverProc.WaitForExit() }
    }
}
finally {
    # 5. Game window closed via X -> cleanly shut down Node server & Ultraleap bridge!
    Stop-ManagedProcess $serverProc
    Stop-ManagedProcess $bridgeProc
}
