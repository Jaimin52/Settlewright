@echo off
setlocal
cd /d "%~dp0"
echo Settlewright private verification - creates one local test account in Mailpit mode.
where docker >nul 2>&1
if errorlevel 1 if exist "%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe" set "PATH=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin;%PATH%"
docker info >nul 2>&1
if errorlevel 1 (
  echo Start Docker Desktop and wait for its engine to be ready.
  goto failed
)
if not exist node_modules\playwright\package.json (
  call npm ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 goto failed
)
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_PATH=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
node scripts\setup.mjs
if errorlevel 1 goto failed
call npm run build
if errorlevel 1 goto failed
docker compose build app
if errorlevel 1 goto failed
docker compose up -d --no-recreate --wait db mailpit
if errorlevel 1 goto failed
docker compose run --rm --no-deps -T backup before-upgrade
if errorlevel 1 goto failed
docker compose run --rm --no-deps -T migrate
if errorlevel 1 goto failed
docker compose up -d --no-deps --wait --wait-timeout 90 app
if errorlevel 1 goto failed
docker compose up -d --no-deps --wait backup
if errorlevel 1 goto failed
node scripts\check-inbox.cjs
if errorlevel 1 goto failed
echo Open http://127.0.0.1:4280/ for the app and http://127.0.0.1:8025/ for Mailpit.
pause
exit /b 0
:failed
echo Private verification did not finish. See the error above.
pause
exit /b 1
