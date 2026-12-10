@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 goto missing_node
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 goto old_node
where npm.cmd >nul 2>nul
if errorlevel 1 goto missing_npm
if not exist "launcher.js" goto missing_files
if not exist "package-lock.json" goto missing_files

node launcher.js %*
set "RADAR_EXIT_CODE=%ERRORLEVEL%"
goto keep_open

:missing_node
echo Node.js was not found. Install Node.js LTS from https://nodejs.org/
echo After installing, close this window and open start-windows.cmd again.
goto failed

:old_node
echo This app requires Node.js 22 or newer.
echo Install the latest LTS version from https://nodejs.org/
goto failed

:missing_npm
echo npm.cmd was not found. Reinstall Node.js LTS with its standard options.
goto failed

:missing_files
echo App files were not found. Extract the complete ZIP first.
echo Put this launcher in the same folder as launcher.js and package.json.
goto failed

:install_failed
echo Could not install dependencies. Check the npm error above and your Internet connection.
goto failed

:failed
set "RADAR_EXIT_CODE=1"
goto keep_open

:keep_open
echo.
echo Radar has stopped. This window will stay open.
echo To retry, type: node launcher.js %*
echo To close this window, click X or type exit.
"%ComSpec%" /d /k
exit /b %RADAR_EXIT_CODE%
