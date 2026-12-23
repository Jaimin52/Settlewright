@echo off
setlocal
cd /d "%~dp0"
where docker >nul 2>&1
if errorlevel 1 if exist "%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe" set "PATH=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin;%PATH%"
docker compose version >nul 2>&1
if errorlevel 1 (
  echo Docker Desktop with Compose is required. For an offline preview use Start-Local.cmd.
  pause
  exit /b 1
)
node scripts/setup.mjs
if errorlevel 1 goto failed
docker compose up --build -d --wait
if errorlevel 1 goto failed
start "" "http://127.0.0.1:4280"
echo PostgreSQL and Settlewright are running. Stop them with docker compose down.
exit /b 0
:failed
echo Startup failed. Check Docker Desktop and make sure port 4280 is available.
pause
exit /b 1
