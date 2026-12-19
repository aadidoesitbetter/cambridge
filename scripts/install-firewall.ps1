# CamBridge Inbound Firewall Rule Provisioner
# Requires Administrator privileges (run during installation or via an elevated PowerShell prompt)

$RuleName = "CamBridge Virtual Webcam"
$AppPath = "$PSScriptRoot\..\dist\win-unpacked\CamBridge.exe"
if (-not (Test-Path $AppPath)) {
    # Fallback to dev electron executable if unpacked not built yet
    $AppPath = "$PSScriptRoot\..\node_modules\electron\dist\electron.exe"
}

Write-Host "=========================================================="
Write-Host "         CAMBRIDGE FIREWALL RULE PROVISIONER              "
Write-Host "=========================================================="
Write-Host "Target Executable: $AppPath"

# Remove existing rules with same name if any
Remove-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue

# 1. Inbound rule for HTTP (9000) & HTTPS/WSS (9001) TCP
New-NetFirewallRule -DisplayName "$RuleName - TCP Signaling" `
    -Direction Inbound `
    -Program $AppPath `
    -Protocol TCP `
    -LocalPort 9000, 9001 `
    -Action Allow `
    -Profile Domain, Private, Public `
    -Description "Allows iPhone Safari to access CamBridge CA download (9000) and signaling (9001) over USB tether and Wi-Fi."

# 2. Inbound rule for WebRTC UDP media traffic
New-NetFirewallRule -DisplayName "$RuleName - WebRTC UDP" `
    -Direction Inbound `
    -Program $AppPath `
    -Protocol UDP `
    -Action Allow `
    -Profile Domain, Private, Public `
    -Description "Allows peer-to-peer WebRTC UDP camera packets from iPhone to CamBridge receiver."

Write-Host "`n[SUCCESS] CamBridge firewall rules configured for Domain, Private, and Public profiles." -ForegroundColor Green
Write-Host "USB Personal Hotspot tethered connections (172.20.10.x) are now unblocked."

