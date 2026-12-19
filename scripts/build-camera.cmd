@echo off
setlocal
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%i"
if not defined VSROOT exit /b 1
call "%VSROOT%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64
if errorlevel 1 exit /b 1
if not exist artifacts\mf mkdir artifacts\mf
set "FLAGS=/nologo /std:c++20 /EHsc /O2 /MT /DNDEBUG /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00 /I native\mf\include /Foartifacts\mf\"
if "%1"=="host" goto host
cl %FLAGS% /LD /MP native\mf\source\*.cpp /Feartifacts\mf\CambridgeSource.dll /link /DEF:native\mf\source\VCamSampleSource.def advapi32.lib mf.lib mfplat.lib mfuuid.lib ole32.lib propsys.lib shlwapi.lib windowsapp.lib strmiids.lib ksuser.lib user32.lib
if errorlevel 1 exit /b 1
:host
cl %FLAGS% native\mf\host.cpp /Feartifacts\mf\CambridgeCamera.exe /link advapi32.lib mf.lib mfreadwrite.lib evr.lib mfsensorgroup.lib mfplat.lib mfuuid.lib ole32.lib
if errorlevel 1 exit /b 1
artifacts\mf\CambridgeCamera.exe test
