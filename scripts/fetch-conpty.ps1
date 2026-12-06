<#
  Downloads Microsoft's official ConPTY package (Microsoft.Windows.Console.ConPTY on nuget.org)
  and copies conpty.dll + OpenConsole.exe next to Termium's exe.

  portable-pty loads a conpty.dll found next to the exe instead of the one built into Windows.
  The newer one passes through OSC sequences (cwd, prompt marks, progress), reflows correctly
  on resize, and behaves the same on every Windows build. It's the same approach WezTerm uses.

  Usage:  powershell -ExecutionPolicy Bypass -File scripts\fetch-conpty.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vendor = Join-Path $root 'src-tauri\vendor\conpty'
$tmp = Join-Path $env:TEMP "termium-conpty-$(Get-Random)"
New-Item -ItemType Directory -Force $vendor, $tmp | Out-Null

$index = Invoke-RestMethod 'https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/index.json'
$version = ($index.versions | Where-Object { $_ -notmatch '-' } | Select-Object -Last 1)
Write-Host "Microsoft.Windows.Console.ConPTY $version"
$pkg = Join-Path $tmp 'conpty.zip'
Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/$version/microsoft.windows.console.conpty.$version.nupkg" -OutFile $pkg
Expand-Archive $pkg -DestinationPath (Join-Path $tmp 'pkg')

$dll = Get-ChildItem (Join-Path $tmp 'pkg') -Recurse -Filter conpty.dll | Where-Object { $_.FullName -match 'x64' } | Select-Object -First 1
$oc = Get-ChildItem (Join-Path $tmp 'pkg') -Recurse -Filter OpenConsole.exe | Where-Object { $_.FullName -match 'x64' } | Select-Object -First 1
if (-not $dll -or -not $oc) { throw "Couldn't find x64 conpty.dll / OpenConsole.exe in the package" }
Copy-Item $dll.FullName, $oc.FullName $vendor -Force

foreach ($dir in 'debug', 'release') {
  $t = Join-Path $root "src-tauri\target\$dir"
  if (Test-Path $t) { Copy-Item (Join-Path $vendor '*') $t -Force; Write-Host "  -> $t" }
}
Remove-Item $tmp -Recurse -Force
Write-Host "Done. Files are in $vendor. Restart Termium to use them."
