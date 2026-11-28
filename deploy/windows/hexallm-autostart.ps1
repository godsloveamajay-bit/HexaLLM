# Starts the WSL distro at Windows logon so its systemd units come up without
# you opening a terminal. WSL2 shuts the distro down when no processes remain,
# so this task is what turns "it runs until I close the laptop" into "it comes
# back after a reboot".
#
# Run once in a normal, non-elevated PowerShell from the repo root:
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\hexallm-autostart.ps1
#
# Remove it with:
#   schtasks /Delete /TN "HexaLLM WSL autostart" /F

$ErrorActionPreference = "Stop"

$distro   = "Ubuntu"
$taskName = "HexaLLM WSL autostart"

# `/bin/true` exits immediately; the distro stays alive because its enabled
# systemd services (vllm, ollama, backend, tunnel) keep running.
$action = New-ScheduledTaskAction -Execute "wsl.exe" -Argument "-d $distro --exec /bin/true"
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $taskName `
    -Action $action -Trigger $trigger -Settings $settings `
    -Description "Boots the HexaLLM WSL distro at logon so its systemd services start." `
    -Force | Out-Null

Write-Host "Registered scheduled task '$taskName' for distro '$distro'."
Write-Host "Check it with:  schtasks /Query /TN `"$taskName`""
