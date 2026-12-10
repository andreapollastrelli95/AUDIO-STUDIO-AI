@echo off
cd /d "%~dp0"
set "STUDIO_PYTHON=python"
if exist ".runtime\venv\Scripts\python.exe" set "STUDIO_PYTHON=.runtime\venv\Scripts\python.exe"
powershell -NoProfile -Command "$address = 'http://127.0.0.1:38471/'; $python = $env:STUDIO_PYTHON; try { $null = Invoke-WebRequest -UseBasicParsing -Uri ($address + 'api/health') -TimeoutSec 1 } catch { Start-Process -FilePath $python -ArgumentList 'audio_studio.py' -WindowStyle Hidden }; for ($i = 0; $i -lt 20; $i++) { try { $null = Invoke-WebRequest -UseBasicParsing -Uri ($address + 'api/health') -TimeoutSec 1; Start-Process $address; exit 0 } catch { Start-Sleep -Milliseconds 250 } }; exit 1"
if errorlevel 1 (
    echo Il servizio AUDIO STUDIO AI non risponde.
    pause
)
