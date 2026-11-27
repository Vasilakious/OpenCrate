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
