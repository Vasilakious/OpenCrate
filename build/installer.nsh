; OpenCrate — custom NSIS hooks for electron-builder (included automatically from build/installer.nsh).
;
; Relaunch after a built-in update.
; OpenCrate updates itself by starting this installer with:  --updated --force-run --opencrate-relaunch
; (builds 1.5.5-hotfix/1.5.6-fixed pass only --updated --force-run).
; electron-builder's assisted (non one-click) installer only honours --force-run in silent mode,
; so after a visible update OpenCrate would stay closed. When either flag is present, this
; hook does what electron-builder's one-click installer does at the same point (files, uninstall
; entry and shortcuts are already in place): start the app as the signed-in user, then finish.
; A normal install from the website, or a silent install-on-quit (/S --updated), has neither flag, so it is unaffected.
!macro customInstall
  Push $R9
  Push $R8
  ClearErrors
  ${GetParameters} $R9
  ${GetOptions} $R9 "--opencrate-relaunch" $R8
  ${if} ${Errors}
    ClearErrors
    ${GetOptions} $R9 "--force-run" $R8
  ${endIf}
  ${ifNot} ${Errors}
    Pop $R8
    Pop $R9
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
    SetErrorLevel 0
    Quit
  ${endIf}
  Pop $R8
  Pop $R9
!macroend

; Settings on uninstall.
; electron-builder keeps %APPDATA%\OpenCrate by default, so uninstalling from Windows Settings
; left every preference behind. Now, when OpenCrate is really being removed (not replaced by an
; update or reinstall), the uninstaller asks whether to remove the settings, history and logs too.
;   --delete-app-data  remove them without asking (OpenCrate's own Uninstall button, "don't keep")
;   --keep-app-data    keep them without asking (OpenCrate's own Uninstall button, "keep")
;   /KEEP_APP_DATA, /S keep them (electron-builder's upgrade path and silent uninstalls)
!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $R9
    Push $R8
    Push $R7
    ${GetParameters} $R9
    StrCpy $R7 "ask"
    ClearErrors
    ${GetOptions} $R9 "--keep-app-data" $R8
    ${ifNot} ${Errors}
      StrCpy $R7 "keep"
    ${endIf}
    ClearErrors
    ${GetOptions} $R9 "/KEEP_APP_DATA" $R8
    ${ifNot} ${Errors}
      StrCpy $R7 "keep"
    ${endIf}
    ClearErrors
    ${GetOptions} $R9 "--delete-app-data" $R8
    ${ifNot} ${Errors}
      StrCpy $R7 "remove"
    ${endIf}
    ${if} $R7 == "ask"
      ${if} ${Silent}
        StrCpy $R7 "keep"
      ${else}
        MessageBox MB_YESNO|MB_ICONQUESTION "Also remove your OpenCrate settings, history and logs?$\r$\n$\r$\nChoose No to keep them for a future reinstall." /SD IDNO IDNO +2
        StrCpy $R7 "remove"
      ${endIf}
    ${endIf}
    ${if} $R7 == "remove"
      ; Always the signed-in user's own %APPDATA%, even for an all-users install.
      ReadEnvStr $R8 APPDATA
      ${if} $R8 != ""
        RMDir /r "$R8\OpenCrate"
        Delete "$R8\OpenCrate-data-location.json"
      ${endIf}
    ${endIf}
    Pop $R7
    Pop $R8
    Pop $R9
  ${endIf}
!macroend
