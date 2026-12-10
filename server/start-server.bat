@echo off
setlocal EnableDelayedExpansion
title myFonts server
cd /d "%~dp0"

echo.
echo  myFonts server
echo  --------------

REM --- Node.js ---
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)

REM --- Tailscale ---
where tailscale >nul 2>nul
if errorlevel 1 (
  echo  Tailscale is not installed. Get it from https://tailscale.com/download and run this again.
  pause
  exit /b 1
)
tailscale status >nul 2>nul
if errorlevel 1 (
  echo  Tailscale is installed but not connected. Open Tailscale, sign in, and run this again.
  pause
  exit /b 1
)

REM --- Dependencies and build ---
if not exist node_modules (
  echo  Installing server dependencies...
  call npm install || (pause & exit /b 1)
)
if not exist dist\index.js (
  echo  Building the server...
  call npm run build || (pause & exit /b 1)
)

REM --- HTTPS certificate from Tailscale (created once, renewed when missing) ---
set "HOSTNAME="
for /f "usebackq delims=" %%H in (`node -e "try{const j=JSON.parse(require('child_process').execFileSync('tailscale',['status','--json']));process.stdout.write(j.Self.DNSName.replace(/\.$/,''))}catch(e){}"`) do set "HOSTNAME=%%H"
if "!HOSTNAME!"=="" (
  echo  Could not read this computer's Tailscale name. Make sure HTTPS Certificates and MagicDNS
  echo  are enabled at https://login.tailscale.com/admin/dns
  pause
  exit /b 1
)
if not exist certs mkdir certs
if not exist "certs\!HOSTNAME!.crt" (
  echo  Requesting an HTTPS certificate for !HOSTNAME! ...
  tailscale cert --cert-file "certs\!HOSTNAME!.crt" --key-file "certs\!HOSTNAME!.key" !HOSTNAME!
  if errorlevel 1 (
    echo  Certificate request failed. Enable HTTPS Certificates at https://login.tailscale.com/admin/dns
    pause
    exit /b 1
  )
)

REM --- Run (the server prints its address, PIN state, devices and last sync) ---
echo.
node dist\index.js
set "CODE=%ERRORLEVEL%"
echo.
echo  Server stopped (exit code %CODE%).
pause
