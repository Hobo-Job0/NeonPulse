@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Resolve-Path '%~dp0').Path.TrimEnd('\'); " ^
  "$desktop = [Environment]::GetFolderPath('Desktop'); " ^
  "$lnkPath = Join-Path $desktop 'NEONPULSE 2.lnk'; " ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$sc = $ws.CreateShortcut($lnkPath); " ^
  "$sc.TargetPath = 'powershell.exe'; " ^
  "$sc.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + (Join-Path $root 'launch_game.ps1') + '\"'; " ^
  "$sc.WorkingDirectory = $root; " ^
  "$sc.IconLocation = (Join-Path $root 'assets\neon_pulse.ico') + ',0'; " ^
  "$sc.WindowStyle = 7; " ^
  "$sc.Description = 'Launch NEONPULSE 2'; " ^
  "$sc.Save(); " ^
  "Write-Host ('Desktop shortcut created at: ' + $lnkPath)"
pause
