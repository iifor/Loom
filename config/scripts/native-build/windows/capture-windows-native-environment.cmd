@echo off
chcp 65001 >nul
call "%LOOM_WINDOWS_VSDEVCMD%" -no_logo -arch=%LOOM_WINDOWS_NATIVE_ARCH% -host_arch=%LOOM_WINDOWS_NATIVE_ARCH%
if errorlevel 1 exit /b 1
echo LOOM_WINDOWS_NATIVE_ENVIRONMENT
set
