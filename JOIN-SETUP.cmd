@echo off
cd /d "%~dp0"
echo Joining the parts into rsL-BarcodeStudio-v1.3-free-2026-Setup.exe ...
copy /b "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part00" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part01" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part02" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part03" "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" >nul
echo Checking the SHA-256 (should be c938690b7e1e83f20b66dc95cc95e133bb6b474818c8510d67cd4b832ed1887f):
certutil -hashfile "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" SHA256
echo Done. Double-click rsL-BarcodeStudio-v1.3-free-2026-Setup.exe to install.
pause
