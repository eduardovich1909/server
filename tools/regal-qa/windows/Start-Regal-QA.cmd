@echo off
setlocal
set "APP=%~dp0launcher.py"
where pyw.exe >nul 2>nul
if not errorlevel 1 (
  start "" pyw.exe -3 "%APP%"
  exit /b 0
)
if exist "%LOCALAPPDATA%\Programs\Python\Python313\pythonw.exe" (
  start "" "%LOCALAPPDATA%\Programs\Python\Python313\pythonw.exe" "%APP%"
  exit /b 0
)
where pythonw.exe >nul 2>nul
if not errorlevel 1 (
  start "" pythonw.exe "%APP%"
  exit /b 0
)
echo Python 3 with Tcl/Tk was not found. Use an installed Python to open launcher.py.
pause
exit /b 1
