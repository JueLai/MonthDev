@echo off
rem MonthDev self-dev mode: backend runs from dist and restarts on demand, frontend uses Vite HMR
set "ROOT=%~dp0"

if not exist "%ROOT%Backend\node_modules" (
    echo [ERROR] Backend dependencies not found: %ROOT%Backend\node_modules
    echo         Run npm install in Backend first
    pause
    exit /b 1
)

if not exist "%ROOT%MonthDev\node_modules" (
    echo [ERROR] Frontend dependencies not found: %ROOT%MonthDev\node_modules
    pause
    exit /b 1
)

start "MonthDev Self-Dev Backend" /D "%ROOT%" cmd /k "chcp 65001 >nul && node scripts\self-dev.mjs"
start "MonthDev Self-Dev Frontend" /D "%ROOT%MonthDev" cmd /k "chcp 65001 >nul && npm run dev"

endlocal
