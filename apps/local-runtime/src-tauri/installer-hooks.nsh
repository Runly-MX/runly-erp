; Runly POS installer hooks (Tauri NSIS). F02-F, F03-A, rc.4 A-2.
;
; The local store holds sales, refunds, cash sessions and the device identity that may not have reached the
; instance yet. Uninstalling (or reinstalling) must never delete it, whatever the "delete application data"
; checkbox says: removing it is a separate, authorized procedure (docs/RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md).
;
; rc.4 A-2: Tauri's "app is running" check asks Restart Manager who has the executable open and aborts (silently, exit
; 2) when it cannot shut that process down. Right after the register closes, normally or forced, the holder is often
; not the register: an antivirus service opens the released file for a scan (seen: ~2.3 s, a critical service that
; Restart Manager may not stop). RunlyWaitForRelease waits on the condition itself, before that check, on install,
; upgrade and uninstall:
;   - while our process is listed: up to 5 s (a closing process leaves in about 1 s; one still there is really running,
;     and Tauri's check closes it or asks to);
;   - then while Restart Manager lists any holder of the executable: up to 10 s. Some antivirus services never let go
;     (McAfee Framework Host, 2026-12-28: every upgrade ended with exit 2). Our process is gone by then, so the old
;     executable is moved aside: Windows allows it while a reader shares the file, the check that follows finds nothing
;     running, and the leftover is deleted at the end or on the next restart. If it cannot be moved, that check reports
;     it as before.
; It ends as soon as nothing holds the file, so a clean machine pays one poll.
; Concurrent attempts (a second installer, an uninstall started during an install): one named mutex per product
; identifier serializes them. Held until the process ends (released even if it dies: WAIT_ABANDONED still acquires).
; After 3 min of waiting the attempt stops with a message instead of writing over a running one.
!macro RunlySetupLock
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\RunlyPOS-${BUNDLEID}-setup") p .R5'
  System::Call 'kernel32::WaitForSingleObject(p R5, i 180000) i .R4'
  IntCmp $R4 258 0 +4 +4
    IfSilent +2
      MessageBox MB_OK|MB_ICONEXCLAMATION "Otra instalación o desinstalación de ${PRODUCTNAME} sigue en curso. Vuelve a intentarlo cuando termine."
    Abort
!macroend

!define /ifndef ERROR_MORE_DATA 234
!macro RunlyWaitForRelease
  StrCpy $R9 0
  runly_release_poll:
    IntOp $R9 $R9 + 1
    nsis_tauri_utils::FindProcess "${MAINBINARYNAME}.exe"
    Pop $R8
    StrCmp $R8 0 0 runly_release_holders
    IntCmp $R9 20 runly_release_done 0 runly_release_done
    Sleep 250
    Goto runly_release_poll
  runly_release_holders:
    IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" 0 runly_release_done
    StrCpy $R7 0
    !insertmacro RestartManager_StartSession $R6
    StrCmp $R6 "" runly_release_checked
    !insertmacro RestartManager_RegisterFile $R6 "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCmp $0 0 0 runly_release_end_session
    System::Call 'RSTRTMGR::RmGetList(p R6, *i .r1, *i .r2, p 0, *i .r3) i .r0'
    IntCmp $0 ${ERROR_MORE_DATA} 0 runly_release_end_session runly_release_end_session
    StrCpy $R7 1
  runly_release_end_session:
    !insertmacro RestartManager_EndSession $R6
  runly_release_checked:
    StrCmp $R7 0 runly_release_done
    IntCmp $R9 40 runly_release_aside 0 runly_release_aside
    Sleep 250
    Goto runly_release_poll
  runly_release_aside:
    Delete "$INSTDIR\${MAINBINARYNAME}.old"
    Rename "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${MAINBINARYNAME}.old"
    ClearErrors
  runly_release_done:
  DetailPrint "Runly POS: executable released after $R9 checks"
!macroend

; Install and silent upgrade: the new installer checks the installed executable before replacing it.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro RunlySetupLock
  !insertmacro RunlyWaitForRelease
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Delete /REBOOTOK "$INSTDIR\${MAINBINARYNAME}.old"
  SetRebootFlag false ; the register works already: nobody has to restart for a leftover file
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $DeleteAppDataCheckboxState 0
  !insertmacro RunlySetupLock
  !insertmacro RunlyWaitForRelease
  Delete /REBOOTOK "$INSTDIR\${MAINBINARYNAME}.old"
  SetRebootFlag false
  IfSilent +2
    MessageBox MB_OK|MB_ICONINFORMATION "Runly POS conserva los datos de esta caja (ventas, devoluciones, cortes y su identidad). Las operaciones pendientes no se pierden al desinstalar. Para retirarlos, sigue el procedimiento autorizado de retirada de datos."
!macroend
