; Imterm installer: look and wording, then hooks.
; This file is included near the top of Tauri's installer script, before any page is built,
; so these defines style the wizard. (Artwork: scripts/installer-art.ps1.)

; Segoe UI, as Windows 11 itself uses, instead of the old dialog font.
SetFont "Segoe UI" 9

!define MUI_WELCOMEPAGE_TITLE "Welcome to Imterm"
!define MUI_WELCOMEPAGE_TEXT "The terminal for coding agents. Run Claude Code, Codex, Gemini CLI and the rest side by side, see which one needs you, and rewind anything they break.$\r$\n$\r$\nImterm installs for your Windows account only. It takes a few seconds and needs no administrator rights.$\r$\n$\r$\nClick Next to continue."

!define MUI_FINISHPAGE_TITLE "Imterm is ready"
!define MUI_FINISHPAGE_TEXT "Start it any time from the Start menu.$\r$\n$\r$\nWhen a new version is out, Imterm shows an Update button and installs it when you say so."
!define MUI_FINISHPAGE_RUN_TEXT "Open Imterm now"
!define MUI_FINISHPAGE_LINK "Read the docs"
!define MUI_FINISHPAGE_LINK_LOCATION "https://imterm.vercel.app/docs/"
!define MUI_FINISHPAGE_LINK_COLOR "4A55F0"

; Remove the per-user "Open in Imterm" Explorer menu when Imterm is uninstalled.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\Imterm"
!macroend
