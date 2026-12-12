param([string]$SiteUrl = 'https://termium.imaginum.in')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$meta = Get-Content -Raw -LiteralPath (Join-Path $root 'website/src/installer.json') | ConvertFrom-Json
$feed = Get-Content -Raw -LiteralPath (Join-Path $root 'website/public/updates/latest.json') | ConvertFrom-Json
$version = $meta.version
if ($version -notmatch '^\d+\.\d+\.\d+$' -or $feed.version -ne $version -or $meta.file -cne "Termium_${version}_x64-setup.exe") {
  throw 'Installer metadata and update feed must match.'
}
$file = Join-Path $root "website/public/download/$($meta.file)"
$hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
$url = "$SiteUrl/download/$($meta.file)"
if ($meta.sha256 -ne $hash -or $feed.platforms.'windows-x86_64'.url -cne $url) {
  throw 'Installer checksum or URL mismatch.'
}
$base = Join-Path $root 'packaging/winget/manifests/t/Termium/Termium'
$out = Join-Path $base $version
New-Item -ItemType Directory -Force -Path $out | Out-Null
$date = ([DateTimeOffset]$feed.pub_date).UtcDateTime.ToString('yyyy-MM-dd')
foreach ($template in Get-ChildItem -LiteralPath (Join-Path $base '0.2.6') -Filter '*.yaml') {
  $body = [IO.File]::ReadAllText($template.FullName).Replace('0.2.6', $version)
  $body = $body -replace '(?m)InstallerSha256: [A-Fa-f0-9]+', "InstallerSha256: $hash"
  $body = $body -replace '(?m)InstallerUrl: \S+', "InstallerUrl: $url"
  $body = $body -replace '(?m)ReleaseDate: [0-9-]+', "ReleaseDate: $date"
  [IO.File]::WriteAllText((Join-Path $out $template.Name), $body, [Text.UTF8Encoding]::new($false))
}
