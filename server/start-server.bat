@echo off
REM myFonts server launcher (stub). Full version with Node/Tailscale checks,
REM address display and status comes in deliverable 9.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. & pause & exit /b 1)
if not exist dist\index.js call npm run build
node dist\index.js
pause
