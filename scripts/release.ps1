<#
  Builds a signed Termium release and puts it on the website, so installed copies offer it.

  Before the first release, create the update signing key (once; keep it and its password safe,
  never commit them):
      pnpm tauri signer generate -w "$env:USERPROFILE\.tauri\imterm.key"

  Each release:
      1. Bump the version in package.json, website/package.json, src-tauri/tauri.conf.json and
         src-tauri/Cargo.toml, and add its notes at the top of src/lib/releases.ts.
      2. $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<your key password>"
      3. powershell -ExecutionPolicy Bypass -File scripts\release.ps1
      4. Commit and push. Vercel publishes the site; installed copies see the update within hours.

  What it does: checks the bundled ConPTY and the key, writes the public key into tauri.conf.json,
  builds the installer and its signature, copies the installer to website/public/download/,
  writes website/public/updates/latest.json, and updates the version, size and SHA-256 shown on
  the download card.
#>
param(
  [string]$KeyPath = (Join-Path $env:USERPROFILE '.tauri\imterm.key'),
  [string]$SiteUrl = 'https://imterm.vercel.app'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
# Read and write as UTF-8 only: Windows PowerShell's Get-Content reads files as ANSI, which
# mangles characters such as "·", "©" and "→" when the text is written back.
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Read-Text([string]$path) { [IO.File]::ReadAllText((Resolve-Path $path).Path, $utf8) }

# -- Checks -----------------------------------------------------------------------------
$conf = Read-Text 'src-tauri\tauri.conf.json' | ConvertFrom-Json
$version = $conf.version
Write-Host "Termium $version" -ForegroundColor Cyan
foreach ($f in 'src-tauri\vendor\conpty\conpty.dll', 'src-tauri\vendor\conpty\OpenConsole.exe') {
  if (-not (Test-Path $f)) { throw "$f is missing. Run: powershell -ExecutionPolicy Bypass -File scripts\fetch-conpty.ps1" }
}
if (-not (Test-Path $KeyPath)) { throw "No signing key at $KeyPath. Create it once with: pnpm tauri signer generate -w `"$KeyPath`"" }
if (-not (Test-Path "$KeyPath.pub")) { throw "The public key $KeyPath.pub is missing." }
if ($null -eq $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { throw 'Set $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD to your key password first (an empty string if it has none).' }
$notesFile = Read-Text 'src\lib\releases.ts'
if ($notesFile -notmatch [regex]::Escape("version: `"$version`"")) { throw "src/lib/releases.ts has no notes for $version. Add them at the top first." }
# The website's Releases page and version labels are built from the same notes.
# Always a production build, whatever NODE_ENV this PC has set (a user-level
# NODE_ENV=development would otherwise ship React's slower development build).
$env:NODE_ENV = 'production'
node scripts/sync-releases.mjs
if ($LASTEXITCODE -ne 0) { throw 'Copying the release notes to the website failed.' }

# The public key goes into the app, so installed copies can verify what they download.
$pub = (Read-Text "$KeyPath.pub").Trim()
$confText = Read-Text 'src-tauri\tauri.conf.json'
$current = $conf.plugins.updater.pubkey
if ($current -ne $pub) {
  if ($current -ne 'REPLACE_WITH_PUBLIC_KEY') { Write-Warning 'Replacing a different public key: copies built with the old one will not accept this update.' }
  $confText = $confText.Replace("`"pubkey`": `"$current`"", "`"pubkey`": `"$pub`"")
  [IO.File]::WriteAllText((Join-Path $root 'src-tauri\tauri.conf.json'), $confText, $utf8)
  Write-Host 'Public key written to src-tauri/tauri.conf.json'
}

# -- Build --------------------------------------------------------------------------------
$env:TAURI_SIGNING_PRIVATE_KEY = (Read-Text $KeyPath).Trim()
try {
  # tauri.updater.conf.json turns on the signed update artifacts (installer .sig).
  pnpm tauri build --config src-tauri/tauri.updater.conf.json
  if ($LASTEXITCODE -ne 0) { throw "The build failed (exit $LASTEXITCODE)." }
} finally {
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
}
$name = "Termium_${version}_x64-setup.exe"
$exe = Join-Path $root "src-tauri\target\release\bundle\nsis\$name"
$sig = "$exe.sig"
if (-not (Test-Path $exe) -or -not (Test-Path $sig)) { throw "Expected $exe and its .sig after the build." }

# -- Website ------------------------------------------------------------------------------
$download = Join-Path $root 'website\public\download'
New-Item -ItemType Directory -Force $download | Out-Null
# Imterm_*: installers from before the rename to Termium.
Get-ChildItem -Path (Join-Path $download '*') -Include 'Termium_*_x64-setup.exe', 'Imterm_*_x64-setup.exe' | Where-Object Name -ne $name | Remove-Item
Copy-Item $exe $download -Force

$updates = Join-Path $root 'website\public\updates'
New-Item -ItemType Directory -Force $updates | Out-Null
# Notes for the update card: the titles of this version's items.
$block = [regex]::Match($notesFile, "version: `"$([regex]::Escape($version))`"[\s\S]*?items: \[([\s\S]*?)\]\s*,?\s*\}")
$titles = [regex]::Matches($block.Groups[1].Value, 'title: "([^"]+)"') | ForEach-Object { '- ' + $_.Groups[1].Value }
$manifest = [ordered]@{
  version = $version
  notes = ($titles -join "`n")
  pub_date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  platforms = [ordered]@{ 'windows-x86_64' = [ordered]@{ signature = (Read-Text $sig).Trim(); url = "$SiteUrl/download/$name" } }
}
[IO.File]::WriteAllText((Join-Path $updates 'latest.json'), ($manifest | ConvertTo-Json -Depth 5), $utf8)

$size = '{0:N1} MB' -f ((Get-Item $exe).Length / 1MB)
$sha = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
# The Releases page shows the installer's checksum (website/vite.config.ts reads this).
$installerInfo = [ordered]@{ version = $version; file = $name; sha256 = $sha } | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $root 'website\src\installer.json'), $installerInfo + "`n", $utf8)
foreach ($page in 'website\index.html', 'website\src\main.ts') {
  $p = Join-Path $root $page
  $t = Read-Text $p
  $t = [regex]::Replace($t, '(Termium|Imterm)_[0-9.]+_x64-setup\.exe', $name)
  if ($page -like '*index.html') {
    $t = [regex]::Replace($t, 'x64 · v[0-9.]+ · [0-9.]+ MB', "x64 · v$version · $size")
    $t = [regex]::Replace($t, 'SHA-256 [0-9a-f]{64}', "SHA-256 $sha")
  }
  [IO.File]::WriteAllText($p, $t, $utf8)
}

Write-Host ''
Write-Host "Released $name ($size)" -ForegroundColor Green
Write-Host "  SHA-256 $sha"
Write-Host '  website/public/download/ and website/public/updates/latest.json are ready.'
Write-Host '  Next: commit and push; Vercel publishes it, and installed copies see the update.'
