@echo off
cd /d "%~dp0"
echo Joining the parts into rsL-BarcodeStudio-v1.3-free-2026-Setup.exe ...
copy /b "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part00" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part01" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part02" + "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe.part03" "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" >nul
echo Checking the SHA-256 (should be b323517908edff98402b3548a50f5614b782cdfd0a025d090630c36efb89bbb5):
certutil -hashfile "rsL-BarcodeStudio-v1.3-free-2026-Setup.exe" SHA256
echo Done. Double-click rsL-BarcodeStudio-v1.3-free-2026-Setup.exe to install.
pause
