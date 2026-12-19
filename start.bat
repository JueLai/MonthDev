@echo off
chcp 65001 >nul
setlocal

set "ROOT=%~dp0"
set "BACKEND=%ROOT%Backend"

if not exist "%BACKEND%\node_modules" (
    echo [ERROR] 未找到后端依赖目录: %BACKEND%\node_modules
    echo         请先在 Backend 目录执行 npm install
    pause
    exit /b 1
)

if not exist "%ROOT%MonthDev\node_modules" (
    echo [ERROR] 未找到前端依赖目录: %ROOT%MonthDev\node_modules
    pause
    exit /b 1
)

rem 后端：开发模式热更新（tsx watch，端口 8100）；新开的窗口需单独切 UTF-8，否则中文日志乱码
start "MonthDev Backend" /D "%BACKEND%" cmd /k "chcp 65001 >nul && npm run dev"

rem 前端：Vite 开发服务器，/api 默认代理到 8100
start "MonthDev Frontend" /D "%ROOT%MonthDev" cmd /k "chcp 65001 >nul && npm run dev"

endlocal
