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

$version = '1.25.261109001'
$expected = '3D77F535DF848E44225C2A8912AC844FECB23F3057732B639F3034B587496F09'
Write-Host "Microsoft.Windows.Console.ConPTY $version"
$pkg = Join-Path $tmp 'conpty.zip'
Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/$version/microsoft.windows.console.conpty.$version.nupkg" -OutFile $pkg
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $pkg).Hash -ne $expected) { throw 'Unexpected ConPTY archive checksum. Installation stopped.' }
Expand-Archive $pkg -DestinationPath (Join-Path $tmp 'pkg')

$dll = Get-Item -LiteralPath (Join-Path $tmp 'pkg\runtimes\win-x64\native\conpty.dll')
$oc = Get-Item -LiteralPath (Join-Path $tmp 'pkg\build\native\runtimes\x64\OpenConsole.exe')
if (-not $dll -or -not $oc) { throw "Couldn't find x64 conpty.dll / OpenConsole.exe in the package" }
Copy-Item $dll.FullName, $oc.FullName $vendor -Force

foreach ($dir in 'debug', 'release') {
  $t = Join-Path $root "src-tauri\target\$dir"
  if (Test-Path $t) { Copy-Item (Join-Path $vendor '*') $t -Force; Write-Host "  -> $t" }
}
Remove-Item $tmp -Recurse -Force
Write-Host "Done. Files are in $vendor. Restart Termium to use them."
