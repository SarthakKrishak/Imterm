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
!define MUI_FINISHPAGE_LINK_LOCATION "https://imterm.vercel.app/docs/"
!define MUI_FINISHPAGE_LINK_COLOR "4A55F0"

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
  ExecWait '$0 /S'
  termium_old_done:
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\Imterm"
!macroend
