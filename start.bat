@echo off
setlocal

cd /d "%~dp0"

echo ==================================================
echo   AIGC-M Studio (Volcengine Ark Native Gateway)
echo ==================================================

set "PY_CMD=python"
if exist "venv\Scripts\python.exe" (
    set "PY_CMD=venv\Scripts\python.exe"
) else if exist ".venv\Scripts\python.exe" (
    set "PY_CMD=.venv\Scripts\python.exe"
)

if not exist ".env" (
    echo [WARN] .env file not found. Please configure ARK_API_KEY ^(Volcengine Ark key^) in .env.
)

if /i "%~1"=="dev" (
    echo [MODE] Dev mode: Backend 8000 + Frontend Vite 5173
    start "AIGC-M Backend" cmd /k "cd /d "%~dp0" && "%PY_CMD%" api\index.py"
    timeout /t 2 /nobreak >nul
    start "" "http://localhost:5173"
    cd /d "%~dp0frontend"
    call npm run dev
    goto :eof
)

if not exist "public\index.html" (
    echo [INFO] public\index.html not found. Building frontend...
    pushd frontend
    call npm run build
    if errorlevel 1 (
        echo [ERROR] Frontend build failed. Please check Node.js.
        popd
        pause
        exit /b 1
    )
    popd
)

echo [MODE] Single-port mode: http://127.0.0.1:8000
echo [INFO] Press Ctrl+C to stop the server.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:8000"
"%PY_CMD%" api\index.py
pause