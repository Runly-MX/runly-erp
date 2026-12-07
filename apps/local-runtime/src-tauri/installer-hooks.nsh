; Runly POS installer hooks (Tauri NSIS). F02-F.
;
; The local store holds sales, refunds, cash sessions and the device identity that may not have reached the
; instance yet. Uninstalling (or reinstalling) must never delete it, whatever the "delete application data"
; checkbox says: removing it is a separate, authorized procedure (docs/RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md).
!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $DeleteAppDataCheckboxState 0
  IfSilent +2
    MessageBox MB_OK|MB_ICONINFORMATION "Runly POS conserva los datos de esta caja (ventas, devoluciones, cortes y su identidad). Las operaciones pendientes no se pierden al desinstalar. Para retirarlos, sigue el procedimiento autorizado de retirada de datos."
!macroend
