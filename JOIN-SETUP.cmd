@echo off
cd /d "%~dp0"
echo Joining the parts into rsL-BarcodeStudio-v1.3-free-2026-Setup.exe ...
copy /b "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part00" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part01" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part02" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part03" "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" >nul
echo Checking the SHA-256 (should be ee484ab30bf2482a4c3b3f89e12bca9b206454244cfaa315079e6723ba13435c):
certutil -hashfile "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" SHA256
echo Done. Double-click rsL-BarcodeStudio-v1.3-free-2026-Setup.exe to install.
pause
