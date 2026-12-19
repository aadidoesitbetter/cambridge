@echo off
setlocal
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%i"
if not defined VSROOT exit /b 1
call "%VSROOT%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64
if errorlevel 1 exit /b 1
if not exist artifacts\mf mkdir artifacts\mf
cl /nologo /std:c++17 /EHsc /W4 /Foartifacts\mf\probe.obj /Feartifacts\mf\probe.exe native\mf\probe.cpp /link mfsensorgroup.lib mfplat.lib mfuuid.lib ole32.lib
if errorlevel 1 exit /b 1
artifacts\mf\probe.exe
