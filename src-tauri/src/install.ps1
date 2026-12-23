# Termium agent installer. Runs in a visible Termium tab so every step and prompt is seen.
# The recipe variables above this line ($Name, $Bin, $Method, $Source, $Package, $NodeMin, $Dirs,
# $Docs, $Note) are written by Termium (src-tauri/src/install.rs) from a fixed list of agents.
# Exit code 0 only when the agent's command was found afterwards and answered --version.

$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$esc = [char]27

function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color }
function Step([string]$text) { Write-Host ''; Write-Host "$esc[1m$text$esc[0m" }
function Fail([string]$text, [int]$code = 1) {
  Write-Host ''
  Say "x  $text" 'Red'
  Say "   Manual steps: $Docs" 'DarkGray'
  Say "   Close this tab when you're done reading." 'DarkGray'
  exit $code
}
function Expand([string]$p) { [Environment]::ExpandEnvironmentVariables($p) }

# New installs change PATH in the registry; this process (like every running app) still has
# the old one. Re-read it the way a new terminal would.
function Refresh-Path {
  $m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $u = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = ((@($m, $u) | Where-Object { $_ }) -join ';')
}

# The agent's command: on PATH, or in the folders its installer is known to use.
function Find-Bin {
  Refresh-Path
  # .exe/.cmd before .ps1: npm's .ps1 shims misread their arguments when called from a script.
  $c = Get-Command $Bin -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $c) { $c = Get-Command $Bin -CommandType ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1 }
  if ($c) { return $c.Source }
  foreach ($d in $Dirs) {
    foreach ($ext in 'exe', 'cmd', 'ps1') {
      $p = Join-Path (Expand $d) "$Bin.$ext"
      if (Test-Path -LiteralPath $p -ErrorAction SilentlyContinue) { return $p }
    }
  }
  return $null
}

# Run a command line in its own PowerShell, so a vendor script that calls `exit` ends that
# process and not this one (which still has to check the result).
function Run-Isolated([string]$command) {
  $p = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
    -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $command) -NoNewWindow -Wait -PassThru
  return $p.ExitCode
}

function Node-Major {
  Refresh-Path
  $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $node) { return 0 }
  $v = (& $node.Source --version 2>$null) -replace '^v', ''
  try { return ([version]$v).Major } catch { return 0 }
}

Write-Host ''
Write-Host "$esc[1;38;5;209m>i  Installing $Name$esc[0m"
Say "    with $Source" 'DarkGray'

$existing = Find-Bin
if ($existing) {
  Say "    $Name is already installed: $existing" 'Green'
  exit 0
}

switch ($Method) {
  'npm' {
    Step "1. Node.js $NodeMin or newer"
    $major = Node-Major
    if ($major -ge $NodeMin) {
      Say "   Node.js $major found." 'Green'
    } else {
      if ($major -gt 0) { Say "   Node.js $major is too old for $Name." 'Yellow' } else { Say "   Node.js isn't installed." 'Yellow' }
      if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Fail "Termium installs Node.js with winget, which isn't on this PC. Install Node.js LTS from https://nodejs.org, then click Install again."
      }
      Say '   Installing Node.js LTS with winget (Microsoft''s package manager).'
      Say '   winget may ask you to accept its terms (type Y), and Windows may ask for permission.' 'DarkGray'
      winget install --id OpenJS.NodeJS.LTS --exact --source winget
      $major = Node-Major
      if ($major -lt $NodeMin) { Fail "Node.js $NodeMin or newer still isn't available (found: $(if ($major) { $major } else { 'none' }))." }
      Say "   Node.js $major installed." 'Green'
    }
    Step "2. $Name"
    $npm = Get-Command npm -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $npm) { Fail "npm wasn't found next to Node.js." }
    $npmExe = $npm.Source
    & $npmExe install -g $Package --no-fund --no-audit --update-notifier=false
    if ($LASTEXITCODE -ne 0) { Fail "npm couldn't install $Package (exit code $LASTEXITCODE). The lines above say why." }
    # npm's global folder isn't always the default (nvm, a custom prefix): ask npm itself.
    $prefix = (& $npmExe prefix -g 2>$null | Select-Object -First 1)
    if ($prefix) { $Dirs = @($prefix.Trim()) + $Dirs }
  }
  'winget' {
    Step "1. $Name"
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      Fail "This needs winget (Microsoft's package manager), which isn't on this PC. Get 'App Installer' from the Microsoft Store, then click Install again."
    }
    Say '   winget may ask you to accept its terms (type Y).' 'DarkGray'
    winget install --id $Package --exact --source winget
    if ($LASTEXITCODE -ne 0 -and -not (Find-Bin)) { Fail "winget couldn't install $Package (exit code $LASTEXITCODE)." }
  }
  'uv' {
    Step '1. uv, which installs Python tools'
    Refresh-Path
    $uv = Get-Command uv -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $uvExe = if ($uv) { $uv.Source } else { Join-Path $env:USERPROFILE '.local\bin\uv.exe' }
    if (Test-Path -LiteralPath $uvExe) {
      Say '   uv found.' 'Green'
    } else {
      Say "   uv isn't installed. Installing it with Astral's official installer (astral.sh/uv/install.ps1)."
      $code = Run-Isolated "irm 'https://astral.sh/uv/install.ps1' | iex"
      if (-not (Test-Path -LiteralPath $uvExe)) { Fail "uv couldn't be installed (exit code $code). The lines above say why." }
    }
    Step "2. $Name"
    # Python comes from uv too, in its own folder: nothing on this PC has to be set up for it.
    & $uvExe tool install --python 3.14 $Package
    if ($LASTEXITCODE -ne 0) { Fail "uv couldn't install $Package (exit code $LASTEXITCODE). The lines above say why." }
  }
  'script' {
    Step "1. $Name"
    # Goose's installer would otherwise start its setup questions in here.
    $env:CONFIGURE = 'false'
    $code = Run-Isolated "irm '$Package' | iex"
    if ($code -ne 0 -and -not (Find-Bin)) { Fail "The official installer stopped with exit code $code. The lines above say why." }
  }
}

Step 'Checking it works'
$path = Find-Bin
if (-not $path) { Fail "The installer finished, but the '$Bin' command can't be found." }

# Some official installers put the command in place without adding its folder to PATH: add it,
# so every terminal (not only Termium) finds it.
$dir = Split-Path $path -Parent
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$onPath = (@($userPath, $machinePath) -join ';').Split(';') | Where-Object { $_ -and ((Expand $_).TrimEnd('\') -ieq $dir.TrimEnd('\')) }
if (-not $onPath) {
  $new = if ($userPath) { "$userPath;$dir" } else { $dir }
  [Environment]::SetEnvironmentVariable('Path', $new, 'User')
  Refresh-Path
  Say "   Added $dir to your PATH." 'DarkGray'
}

# --version, with a time limit so a CLI that wants input can't hang the tab.
$job = Start-Job -ScriptBlock { param($p) & $p --version 2>&1 | Select-Object -First 3 } -ArgumentList $path
$done = Wait-Job $job -Timeout 60
$out = if ($done) { (Receive-Job $job | Out-String).Trim() } else { '' }
Remove-Job $job -Force -ErrorAction SilentlyContinue
if (-not $done) { Fail "'$Bin --version' didn't answer within a minute." }
if (-not $out) { Fail "'$Bin --version' printed nothing." }

Write-Host ''
Say "OK $Name is installed: $out" 'Green'
Say "   $path" 'DarkGray'
if ($Note) { Say "   $Note" 'Yellow' }
exit 0
