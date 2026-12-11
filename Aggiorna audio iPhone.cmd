@echo off
cd /d "%~dp0"
set "STUDIO_PYTHON=python"
if exist ".runtime\venv\Scripts\python.exe" set "STUDIO_PYTHON=.runtime\venv\Scripts\python.exe"
"%STUDIO_PYTHON%" cloud\publish_audio.py --sync-voice https://wfzrajatbmwprdynkpck.supabase.co/functions/v1/audio-studio-library
pause
