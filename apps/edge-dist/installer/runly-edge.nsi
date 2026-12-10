; F03-E: Runly Edge installer, LAB identity (mx.runly.edge.lab), per-user, unsigned.
;   makensis /DVERSION=0.1.0-rc.1 /DSRC=<dist root> /DOUT=<setup.exe> runly-edge.nsi
; Silent use:  Setup.exe /S [/DATA=<data dir>] [/D=<install dir>]          (install or upgrade)
;              Uninstall.exe /S [/PURGE]                                     (data is KEPT unless /PURGE)
; Upgrade: before any program file is replaced, the running host is stopped and a VERIFIED pre-upgrade backup is
; written (runly-edge upgrade-prepare). If that fails the installer aborts and the old version stays intact.
; Machine-wide service mode (Program Files + ProgramData + Windows service) is NOT part of this lab installer.
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define PRODUCT "Runly Edge Lab"
!define IDENT "mx.runly.edge.lab"
!define REGKEY "Software\Runly\EdgeLab"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${IDENT}"

Name "${PRODUCT} ${VERSION}"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Runly Edge Lab"
!ifdef FASTCOMP
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
!endif
ShowInstDetails show

!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"

Var DATA
Var PREV

Function .onInit
  ReadRegStr $PREV HKCU "${REGKEY}" "InstallDir"
  ${If} $PREV != ""
    StrCpy $INSTDIR $PREV
  ${EndIf}
  ReadRegStr $DATA HKCU "${REGKEY}" "DataDir"
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/DATA=" $1
  ${IfNot} ${Errors}
    StrCpy $DATA $1
  ${EndIf}
  ${If} $DATA == ""
    StrCpy $DATA "$LOCALAPPDATA\Runly Edge Lab\data"
  ${EndIf}
FunctionEnd

Section "Runly Edge"
  ; Upgrade: stop + verified backup BEFORE touching program files.
  ${If} ${FileExists} "$INSTDIR\runly-edge.cmd"
    DetailPrint "Preparando la actualización (detener y respaldar)..."
    nsExec::ExecToLog '"$INSTDIR\runtime\node.exe" "$INSTDIR\app\runly-edge.mjs" upgrade-prepare --data "$DATA"'
    Pop $0
    ${If} $0 != 0
      DetailPrint "No se pudo preparar la actualización (código $0). La versión instalada no se modificó."
      SetErrorLevel 3
      Abort "No se pudo crear el respaldo previo a la actualización. La versión instalada no se modificó."
    ${EndIf}
    ; Program files are replaced as a whole (old bundles, migrations or modules never linger).
    RMDir /r "$INSTDIR\app"
    RMDir /r "$INSTDIR\pgsql"
    RMDir /r "$INSTDIR\runtime"
  ${EndIf}
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${SRC}\*.*"
  CreateDirectory "$DATA"
  nsExec::ExecToLog '"$INSTDIR\runtime\node.exe" "$INSTDIR\app\runly-edge.mjs" init-config --data "$DATA"'
  Pop $0
  WriteRegStr HKCU "${REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "DataDir" "$DATA"
  WriteRegStr HKCU "${REGKEY}" "Version" "${VERSION}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "Runly"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  CreateDirectory "$SMPROGRAMS\${PRODUCT}"
  CreateShortcut "$SMPROGRAMS\${PRODUCT}\Iniciar Runly Edge.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\runly-edge.mjs" run --data "$DATA"'
  CreateShortcut "$SMPROGRAMS\${PRODUCT}\Administrar Runly Edge.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\runly-edge.mjs" open --data "$DATA"'
  CreateShortcut "$SMPROGRAMS\${PRODUCT}\Detener Runly Edge.lnk" "$INSTDIR\runtime\node.exe" '"$INSTDIR\app\runly-edge.mjs" stop --data "$DATA"'
SectionEnd

Section "Uninstall"
  ReadRegStr $DATA HKCU "${REGKEY}" "DataDir"
  ${If} $DATA != ""
    nsExec::ExecToLog '"$INSTDIR\runtime\node.exe" "$INSTDIR\app\runly-edge.mjs" stop --data "$DATA"'
    Pop $0
  ${EndIf}
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\pgsql"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\licenses"
  Delete "$INSTDIR\manifest.json"
  Delete "$INSTDIR\THIRD_PARTY.md"
  Delete "$INSTDIR\runly-edge.cmd"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  RMDir /r "$SMPROGRAMS\${PRODUCT}"
  ; Data (database, identity, logs, backups config) is kept unless explicitly purged.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PURGE" $1
  ${IfNot} ${Errors}
  ${AndIf} $DATA != ""
    RMDir /r "$DATA"
  ${EndIf}
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "${REGKEY}"
SectionEnd
