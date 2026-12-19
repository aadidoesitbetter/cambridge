# CamBridge DirectShow Virtual Camera Unregistration Script
# Run with Administrator privileges

$FilterDir = "$PSScriptRoot\..\native\bin"
$Dll64 = "$FilterDir\CamBridgeCam64.dll"
$Dll32 = "$FilterDir\CamBridgeCam32.dll"

Write-Host "Unregistering CamBridge DirectShow filters..."

if (Test-Path $Dll64) {
    Start-Process -FilePath "regsvr32.exe" -ArgumentList "/u /s `"$Dll64`"" -Wait
    Write-Host "[SUCCESS] 64-bit filter unregistered." -ForegroundColor Green
}

if (Test-Path $Dll32) {
    Start-Process -FilePath "C:\Windows\SysWOW64\regsvr32.exe" -ArgumentList "/u /s `"$Dll32`"" -Wait
    Write-Host "[SUCCESS] 32-bit filter unregistered." -ForegroundColor Green
}

