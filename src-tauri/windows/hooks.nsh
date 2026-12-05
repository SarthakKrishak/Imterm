; Imterm installer hooks.
; Remove the per-user "Open in Imterm" Explorer menu when Imterm is uninstalled.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Imterm"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\Imterm"
!macroend
