@echo off
setlocal
cd /d "%~dp0" || goto error
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo Installez Node.js 24 LTS depuis https://nodejs.org/ puis relancez ce fichier.
  goto error
)
if not exist "node_modules\express\package.json" (
  echo Installation locale des dependances. Internet est necessaire au premier lancement.
  call npm.cmd ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 goto error
)
echo Demonstration sur http://127.0.0.1:3100 - attendez les identifiants ci-dessous.
call npm.cmd run demo
if errorlevel 1 goto error
exit /b 0
:error
echo La demonstration ne peut pas demarrer. Consultez TEST-WINDOWS.md.
pause
exit /b 1
