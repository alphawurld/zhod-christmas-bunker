@echo off
rem Zhod Christmas Bunker - double-click this file to play on Windows.
rem It starts a small local web server in this folder and opens the game in your browser.
setlocal EnableExtensions
cd /d "%~dp0"
title Zhod Christmas Bunker

rem pick a free port
set PORT=8000
:pick
netstat -ano 2>nul | find ":%PORT% " | find "LISTENING" >nul && (set /a PORT+=1 & goto :pick)

rem find something that can serve the folder: Python, then Node, then PowerShell (always present on Windows)
set RUN=
where py >nul 2>nul && set "RUN=py -3 serve.py"
if not defined RUN ( where python >nul 2>nul && set "RUN=python serve.py" )
if not defined RUN ( where node >nul 2>nul && set "RUN=node serve.mjs" )
if not defined RUN ( where powershell >nul 2>nul && set "RUN=powershell -NoProfile -ExecutionPolicy Bypass -File serve.ps1" )
if not defined RUN goto :nohost

echo.
echo  Zhod Christmas Bunker
echo  Starting the local web server on http://localhost:%PORT%/
echo  Keep the server window open while you play. Close it to stop.
echo.
start "Zhod Christmas Bunker server" %RUN% %PORT%
ping -n 3 127.0.0.1 >nul
netstat -ano 2>nul | find ":%PORT% " | find "LISTENING" >nul || goto :failed
start "" "http://localhost:%PORT%/"
echo  The game opens in your browser at http://localhost:%PORT%/
echo  If the browser does not open by itself, paste that address into it.
echo.
pause
exit /b 0

:failed
echo.
echo  The server did not start on port %PORT% (the window "Zhod Christmas Bunker server" shows why).
echo  Close that window, then double-click this file again; it tries the next free port.
echo.
pause
exit /b 1

:nohost
echo.
echo  Nothing was found to start a local web server (Python, Node or PowerShell).
echo  Install Python from https://www.python.org/downloads/ (tick "Add python.exe to PATH"),
echo  then double-click this file again.
echo.
pause
exit /b 1
