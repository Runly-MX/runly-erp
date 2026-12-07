; Runly POS installer hooks (Tauri NSIS). F02-F, F03-A.
;
; The local store holds sales, refunds, cash sessions and the device identity that may not have reached the
; instance yet. Uninstalling (or reinstalling) must never delete it, whatever the "delete application data"
; checkbox says: removing it is a separate, authorized procedure (docs/RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md).
!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $DeleteAppDataCheckboxState 0
  ; F03-A: after a forced close the dying process is still listed and holds the executable for a moment. Tauri's "app
  ; is running" check (Restart Manager) then cannot shut it down and a silent uninstall aborts with no message. Wait
  ; while the process is listed or the executable is locked (up to 5 s); a process still there after that is really
  ; running and is left to that check, which closes it or asks to.
  StrCpy $R9 0
  runly_wait_unlock:
    nsis_tauri_utils::FindProcess "${MAINBINARYNAME}.exe"
    Pop $R8
    ClearErrors
    FileOpen $R7 "$INSTDIR\${MAINBINARYNAME}.exe" a
    IfErrors runly_still_busy
    FileClose $R7
    StrCmp $R8 0 runly_still_busy runly_unlock_done
  runly_still_busy:
    IntOp $R9 $R9 + 1
    IntCmp $R9 20 runly_unlock_done
    Sleep 250
    Goto runly_wait_unlock
  runly_unlock_done:
  IfSilent +2
    MessageBox MB_OK|MB_ICONINFORMATION "Runly POS conserva los datos de esta caja (ventas, devoluciones, cortes y su identidad). Las operaciones pendientes no se pierden al desinstalar. Para retirarlos, sigue el procedimiento autorizado de retirada de datos."
!macroend
