<#
  "Open in Termium" in the Windows 11 right-click menu (not only under "Show more options").

  Windows 11 lists only packaged IExplorerCommand handlers in its main menu, so this
  builds a tiny sparse package around termium_shell.dll, signs it and registers it with
  Termium's install folder as the external location. The submenu shows exactly what Termium's
  Settings → Integrations switch writes, so that switch keeps controlling both menus.

  Production (with the code-signing certificate Termium ships with):
    scripts\explorer-menu.ps1 -Install -InstallDir "C:\...\Termium" -Pfx sign.pfx -PfxPassword (Read-Host -AsSecureString)

  Development on this PC (creates a local signing certificate the first time; that step
  needs an elevated PowerShell, because Windows only installs packages whose signer the
  machine trusts):
    scripts\explorer-menu.ps1 -Install -InstallDir src-tauri\target\release -DevCert

  Remove it again:
    scripts\explorer-menu.ps1 -Uninstall [-RemoveDevCert]
    scripts\explorer-menu.ps1 -Status
#>
[CmdletBinding(DefaultParameterSetName = 'Status')]
param(
  [Parameter(ParameterSetName = 'Install', Mandatory)] [switch]$Install,
  [Parameter(ParameterSetName = 'Install', Mandatory)] [string]$InstallDir,
  [Parameter(ParameterSetName = 'Install')] [string]$Pfx,
  [Parameter(ParameterSetName = 'Install')] [securestring]$PfxPassword,
  [Parameter(ParameterSetName = 'Install')] [switch]$DevCert,
  [Parameter(ParameterSetName = 'Uninstall', Mandatory)] [switch]$Uninstall,
  [Parameter(ParameterSetName = 'Uninstall')] [switch]$RemoveDevCert,
  [Parameter(ParameterSetName = 'Status')] [switch]$Status
)
$ErrorActionPreference = 'Stop'
$PackageName = 'Termium.ExplorerMenu'
$DevSubject = 'CN=Termium Dev (Local)'
$root = Split-Path -Parent $PSScriptRoot

function Get-SdkTool([string]$name) {
  $bin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
  $tool = Get-ChildItem $bin -Directory -ErrorAction SilentlyContinue | Where-Object Name -like '10.*' |
    Sort-Object { [version]$_.Name } -Descending | ForEach-Object { Join-Path $_.FullName "x64\$name" } |
    Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $tool) { throw "$name not found. Install the Windows 10/11 SDK." }
  $tool
}

function Get-DevCert {
  Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $DevSubject -and $_.NotAfter -gt (Get-Date) } | Select-Object -First 1
}

if ($Status -or $PSCmdlet.ParameterSetName -eq 'Status') {
  $p = Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue
  if ($p) { "Installed: $($p.PackageFullName)"; "Install folder: $($p.InstallLocation)" } else { 'Not installed.' }
  $c = Get-DevCert
  if ($c) { "Local development certificate: $($c.Thumbprint)" }
  return
}

if ($Uninstall) {
  Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue | Remove-AppxPackage
  'Removed the Windows 11 menu package.'
  if ($RemoveDevCert) {
    $c = Get-DevCert
    if ($c) {
      Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Thumbprint -eq $c.Thumbprint | Remove-Item
      Remove-Item "Cert:\CurrentUser\My\$($c.Thumbprint)"
      'Removed the local development certificate.'
    }
  }
  return
}

# ── Install ──
$InstallDir = (Resolve-Path $InstallDir).Path
foreach ($f in 'termium.exe', 'termium_shell.dll') {
  if (-not (Test-Path (Join-Path $InstallDir $f))) { throw "$f not found in $InstallDir. Build it first: pnpm tauri build --no-bundle, then cargo build --release -p termium-shell-ext (in src-tauri)." }
}
if (-not $Pfx -and -not $DevCert) { throw 'Choose how to sign: -Pfx <certificate.pfx> for releases, or -DevCert on a development PC.' }

if ($DevCert) {
  $cert = Get-DevCert
  if (-not $cert) {
    $cert = New-SelfSignedCertificate -Type Custom -Subject $DevSubject -KeyUsage DigitalSignature -FriendlyName 'Termium Explorer menu (local development)' `
      -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(2) `
      -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    "Created a local signing certificate: $($cert.Thumbprint)"
  }
  $trusted = Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Thumbprint -eq $cert.Thumbprint
  if (-not $trusted) {
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $isAdmin) { throw 'Trusting the local certificate needs an elevated PowerShell (once). Re-run this command as administrator.' }
    $cer = Join-Path $env:TEMP 'termium-dev-signing.cer'
    Export-Certificate -Cert $cert -FilePath $cer | Out-Null
    Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
    Remove-Item $cer
    'Trusted the local certificate for package installs on this PC.'
  }
  $publisher = $cert.Subject
} else {
  $pfxCert = Get-PfxData -FilePath $Pfx -Password $PfxPassword
  $publisher = $pfxCert.EndEntityCertificates[0].Subject
}

$conf = Get-Content (Join-Path $root 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
$version = "$($conf.version).0"

$stage = Join-Path $env:TEMP "termium-explorer-menu-$(Get-Random)"
New-Item -ItemType Directory -Force (Join-Path $stage 'Assets') | Out-Null
$manifest = Get-Content (Join-Path $root 'src-tauri\windows\explorer-menu\AppxManifest.xml') -Raw
$manifest = $manifest.Replace('__PUBLISHER__', [Security.SecurityElement]::Escape($publisher)).Replace('__VERSION__', $version)
Set-Content -Path (Join-Path $stage 'AppxManifest.xml') -Value $manifest -Encoding UTF8
foreach ($a in 'StoreLogo.png', 'Square150x150Logo.png', 'Square44x44Logo.png') {
  Copy-Item (Join-Path $root "src-tauri\icons\$a") (Join-Path $stage "Assets\$a")
}

$msix = Join-Path $env:TEMP 'Termium.ExplorerMenu.msix'
$out = & (Get-SdkTool 'makeappx.exe') pack /d $stage /p $msix /nv /o 2>&1
if ($LASTEXITCODE) { throw "makeappx failed:`n$(($out | Select-String 'error') -join "`n")" }
if ($DevCert) {
  $out = & (Get-SdkTool 'signtool.exe') sign /fd SHA256 /sha1 $cert.Thumbprint /s My $msix 2>&1
} else {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($PfxPassword))
  $out = & (Get-SdkTool 'signtool.exe') sign /fd SHA256 /f $Pfx /p $plain /tr http://timestamp.acs.microsoft.com /td SHA256 $msix 2>&1
}
if ($LASTEXITCODE) { throw "signtool failed:`n$($out -join "`n")" }

Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue | Remove-AppxPackage
Add-AppxPackage -Path $msix -ExternalLocation $InstallDir
Remove-Item $stage -Recurse -Force
Remove-Item $msix -Force
"Installed. Right-click a folder (or inside one) in Explorer: 'Open in Termium' is in the main menu."
'If an Explorer window was already open, open a new one to see it.'
