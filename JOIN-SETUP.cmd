@echo off
cd /d "%~dp0"
echo Joining the parts into rsL-BarcodeStudio-v1.3-free-2026-Setup.exe ...
copy /b "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part00" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part01" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part02" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part03" "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" >nul
echo Checking the SHA-256 (should be 55a74ab4f5ed9fb25fdb0f91676c48190bb74c65098f8bf606f66ea14c38fbde):
certutil -hashfile "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" SHA256
echo Done. Double-click rsL-BarcodeStudio-v1.3-free-2026-Setup.exe to install.
pause
