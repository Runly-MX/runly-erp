@echo off
rem Keeps the outbound block of B3-19 installed for the RunlyPOS account. Run it again after Windows updates WebView2. Undo: b319-firewall.ps1 -Action Revert
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList @('-NoExit','-NoProfile','-ExecutionPolicy','Bypass','-File',([char]34+'%~dp0b319-firewall.ps1'+[char]34),'-Action','Install','-User','RunlyPOS')"
