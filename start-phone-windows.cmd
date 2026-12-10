@echo off
setlocal
call "%~dp0start-windows.cmd" --remote
exit /b %ERRORLEVEL%
