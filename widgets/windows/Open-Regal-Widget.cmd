@echo off
setlocal
set "WIDGET_PATH=%~dp0Regal-Widget.html"
set "WIDGET_URI=file:///%WIDGET_PATH:\=/%"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
  start "" "%EDGE%" --app="%WIDGET_URI%" --window-size=420,470
) else (
  start "" "%WIDGET_PATH%"
)
endlocal
