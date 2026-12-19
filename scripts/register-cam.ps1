# CamBridge DirectShow Virtual Camera Registration Script
# Run with Administrator privileges

$FilterDir = "$PSScriptRoot\..\native\bin"
$Dll64 = "$FilterDir\CamBridgeCam64.dll"
$Dll32 = "$FilterDir\CamBridgeCam32.dll"

Write-Host "=========================================================="
Write-Host "        REGISTERING CAMBRIDGE DIRECTSHOW WEBCAM          "
Write-Host "=========================================================="

if (Test-Path $Dll64) {
    Write-Host "Registering 64-bit filter: $Dll64"
    Start-Process -FilePath "regsvr32.exe" -ArgumentList "/s `"$Dll64`"" -Wait
    Write-Host "[SUCCESS] 64-bit DirectShow filter registered." -ForegroundColor Green
} else {
    Write-Warning "64-bit DLL not found at $Dll64. Compile filter first."
}

if (Test-Path $Dll32) {
    Write-Host "Registering 32-bit filter: $Dll32"
    Start-Process -FilePath "C:\Windows\SysWOW64\regsvr32.exe" -ArgumentList "/s `"$Dll32`"" -Wait
    Write-Host "[SUCCESS] 32-bit DirectShow filter registered." -ForegroundColor Green
}

Write-Host "`nRestart Discord, OBS, or Zoom to pick up 'CamBridge' in device lists."

