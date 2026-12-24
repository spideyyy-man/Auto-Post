@echo off
rem Puts a Content OS icon on the Desktop that runs start.cmd.
set "COS_HERE=%~dp0"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Content OS.lnk');$s.TargetPath=$env:COS_HERE+'start.cmd';$s.WorkingDirectory=$env:COS_HERE;$s.Save()"
if errorlevel 1 (echo The shortcut could not be made.) else (echo Content OS is on your Desktop.)
