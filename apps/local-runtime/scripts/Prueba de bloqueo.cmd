@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0b319-check.ps1"
if errorlevel 1 pause
