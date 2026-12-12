; Termium installer: look and wording, then hooks.
; This file is included near the top of Tauri's installer script, before any page is built,
; so these defines style the wizard. (Artwork: scripts/installer-art.ps1.)

; Segoe UI, as Windows 11 itself uses, instead of the old dialog font.
SetFont "Segoe UI" 9

!define MUI_WELCOMEPAGE_TITLE "Welcome to Termium"
!define MUI_WELCOMEPAGE_TEXT "The terminal for coding agents. Run Claude Code, Codex, Gemini CLI and the rest side by side, see which one needs you, and rewind anything they break.$\r$\n$\r$\nTermium installs for your Windows account only. It takes a few seconds and needs no administrator rights.$\r$\n$\r$\nClick Next to continue."

!define MUI_FINISHPAGE_TITLE "Termium is ready"
!define MUI_FINISHPAGE_TEXT "Start it any time from the Start menu.$\r$\n$\r$\nWhen a new version is out, Termium shows an Update button and installs it when you say so."
!define MUI_FINISHPAGE_RUN_TEXT "Open Termium now"
!define MUI_FINISHPAGE_LINK "Read the docs"
!define MUI_FINISHPAGE_LINK_LOCATION "https://termium.imaginum.in/docs/"
!define MUI_FINISHPAGE_LINK_COLOR "C2531D"

; Remove the per-user "Open in Termium" Explorer menu when Termium is uninstalled.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Termium"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Termium"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\Termium"
!macroend

; Termium used to be called Imterm. Installing Termium (by hand, or as the update offered to
; Imterm 0.2.x) removes the old Imterm app: its program files, Start menu entry and Explorer
; menu, so there aren't two copies. Its settings stay where they are; Termium copies them on
; its first start. Skipped if Termium was installed into Imterm's own folder.
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Imterm" "UninstallString"
  ReadRegStr $1 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Imterm" "InstallLocation"
  ; Plain jumps rather than LogicLib, so this doesn't depend on what Tauri's template includes.
  StrCmp $0 "" termium_old_done
  StrCmp $1 '"$INSTDIR"' termium_old_done
  StrCmp $1 "$INSTDIR" termium_old_done
  StrCpy $2 $0 1
  StrCmp $2 '"' termium_old_quoted
  IfFileExists "$0" 0 termium_old_done
  ExecWait '"$0" /S'
  Goto termium_old_done
  termium_old_quoted:
  ExecWait '$0 /S'
  termium_old_done:
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\Imterm"

  ; Start menu entry. Updates run this installer with /UPDATE, and Tauri's installer then only
  ; refreshes shortcuts that already exist; it never creates one. Copies updated from Imterm had
  ; no Termium shortcut (and the step above removes Imterm's), so Termium was missing from the
  ; Start menu and Windows search. Create it when it's missing, unless /NS asked for none.
  IntCmp $UpdateMode 1 0 termium_sm_done termium_sm_done
  IntCmp $NoShortcutMode 1 termium_sm_done
  IfFileExists "$SMPROGRAMS\${PRODUCTNAME}\${PRODUCTNAME}.lnk" termium_sm_done
  IfFileExists "$SMPROGRAMS\${PRODUCTNAME}.lnk" termium_sm_done
  CreateDirectory "$SMPROGRAMS\${PRODUCTNAME}"
  CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  ; The same app id Tauri gives its own shortcuts, so notifications and taskbar pins match.
  !ifmacrodef SetLnkAppUserModelId
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}\${PRODUCTNAME}.lnk"
  !endif
  termium_sm_done:

  ; Windows caches app icons by file path, and an update keeps the path: without this, the Start
  ; menu, search, taskbar pins and notifications keep showing the icon of the old version.
  ; Tell the shell icons changed (SHCNE_ASSOCCHANGED, flushed), then rebuild the icon cache.
  ; The installer is 32-bit: Sysnative reaches the 64-bit System32 (a plain System32 path would be
  ; redirected to SysWOW64). Exec doesn't wait, so the installer never hangs on it.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, i 0, i 0)'
  IfFileExists "$WINDIR\Sysnative\ie4uinit.exe" 0 termium_ie4_32
    Exec '"$WINDIR\Sysnative\ie4uinit.exe" -show'
    Goto termium_ie4_done
  termium_ie4_32:
  IfFileExists "$WINDIR\System32\ie4uinit.exe" 0 termium_ie4_done
    Exec '"$WINDIR\System32\ie4uinit.exe" -show'
  termium_ie4_done:
!macroend
