@echo off
cd /d "%~dp0"
python dmx_lan.py %*
if errorlevel 1 pause
