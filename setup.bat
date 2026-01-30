@echo off
echo ========================================
echo   Instalador do Servidor TWG Alarm
echo ========================================
echo.

:: Verificar Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo ERRO: Node.js nao encontrado!
    echo Baixe em: https://nodejs.org/
    pause
    exit /b 1
)

:: Criar estrutura
echo Criando estrutura de diretorios...
if not exist config mkdir config
if not exist logs mkdir logs
if not exist webhooks mkdir webhooks

:: Criar package.json
echo.
echo Criando package.json...
echo {
echo   "name": "twg-alarm-server",
echo   "version": "1.0.0",
echo   "description": "Servidor para receber alarmes de cameras TWG",
echo   "main": "server.js",
echo   "scripts": {
echo     "start": "node server.js",
echo     "dev": "nodemon server.js"
echo   },
echo   "dependencies": {
echo     "express": "^4.18.2",
echo     "axios": "^1.4.0",
echo     "dotenv": "^16.0.3",
echo     "winston": "^3.9.0",
echo     "onvif": "^0.6.7"
echo   },
echo   "devDependencies": {
echo     "nodemon": "^2.0.22"
echo   }
echo } > package.json

:: Criar .env
echo.
echo Criando arquivo .env...
echo # Servidor > .env
echo PORT=3000 >> .env
echo LOG_LEVEL=info >> .env
echo. >> .env
echo # Camera TWG >> .env
echo CAMERA_HOST=172.32.10.192 >> .env
echo CAMERA_PORT=80 >> .env
echo CAMERA_USER=admin >> .env
echo CAMERA_PASS=sua_senha >> .env
echo CAMERA_NAME=TWG Camera >> .env
echo. >> .env
echo # Conexao automatica >> .env
echo AUTO_CONNECT=true >> .env
echo. >> .env
echo # Webhooks (separados por virgula) >> .env
echo # WEBHOOK_URLS=https://discord.com/api/webhooks/seu_id >> .env

:: Instalar dependencias
echo.
echo Instalando dependencias...
call npm install

echo.
echo ========================================
echo Instalacao concluida!
echo.
echo Para iniciar o servidor:
echo npm start
echo.
echo Para modo desenvolvimento:
echo npm run dev
echo.
echo Configure o arquivo .env com os dados da sua camera
echo ========================================
pause