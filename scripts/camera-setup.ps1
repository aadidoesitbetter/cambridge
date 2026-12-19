[CmdletBinding()]
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run camera setup in an administrator PowerShell window.'
}
if (-not [Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell.' }
$bin = Join-Path $PSScriptRoot '..\artifacts\mf\CambridgeSource.dll'
$folder = Join-Path $env:ProgramFiles 'Cambridge Virtual Camera'
$dll = Join-Path $folder 'CambridgeSource.dll'
$key = 'HKLM:\SOFTWARE\Classes\CLSID\{398ADE10-AFFE-47EC-B3A6-11778131CA12}'
$server = Join-Path $key 'InprocServer32'
if ((Test-Path -LiteralPath $folder) -and ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected camera directory link.' }
if ((Test-Path -LiteralPath $dll) -and ((Get-Item -LiteralPath $dll).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected camera DLL link.' }
if ((Test-Path -LiteralPath $server) -and (Get-Item -LiteralPath $server).GetValue('') -ne $dll) { throw 'Camera identifier is already in use by another installation.' }
if ($Remove) {
    if (Test-Path -LiteralPath $server) { Remove-Item -LiteralPath $server }
    if ((Test-Path -LiteralPath $key) -and (Get-Item -LiteralPath $key).SubKeyCount -eq 0) { Remove-Item -LiteralPath $key }
    if (Test-Path -LiteralPath $dll) { Remove-Item -LiteralPath $dll }
    if ((Test-Path -LiteralPath $folder) -and -not (Get-ChildItem -LiteralPath $folder -Force)) { Remove-Item -LiteralPath $folder }
    Write-Output 'Cambridge camera source removed.'
    return
}
if (-not (Test-Path -LiteralPath $bin -PathType Leaf)) { throw 'Build the camera first.' }
if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder | Out-Null }
Copy-Item -LiteralPath $bin -Destination $dll -Force
if ((Get-FileHash -LiteralPath $bin).Hash -ne (Get-FileHash -LiteralPath $dll).Hash) { throw 'DLL verification failed.' }
if (-not (Test-Path -LiteralPath $server)) { New-Item -Path $server -Force | Out-Null }
Set-Item -LiteralPath $server -Value $dll
New-ItemProperty -LiteralPath $server -Name ThreadingModel -Value Both -PropertyType String -Force | Out-Null
if ((Get-Item -LiteralPath $server).GetValue('') -ne $dll) { throw 'Registration verification failed.' }
Write-Output 'Cambridge camera source registered. Start Virtual Camera from the desktop app.'
