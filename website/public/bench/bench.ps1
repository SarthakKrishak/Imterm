param([Parameter(Mandatory)][string]$Out)
# Output throughput benchmark, run inside the terminal being measured.
# Writes raw UTF-8 bytes to the console (like `cat`), so the time is the terminal's: a terminal
# that can't keep up makes the write block. Each workload: one warm-up, then 3 timed runs.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$stdout = [Console]::OpenStandardOutput()
$utf8 = New-Object System.Text.UTF8Encoding($false)
$E = [char]27

function Make-Chunk([scriptblock]$line, [int]$bytes) {
  $sb = New-Object System.Text.StringBuilder
  $i = 0
  while ($sb.Length -lt $bytes) { [void]$sb.Append((& $line $i)); $i++ }
  $utf8.GetBytes($sb.ToString())
}

$words = 'the quick brown fox jumps over the lazy dog while agents edit files and run tests'.Split(' ')
$plain = Make-Chunk { param($i) "{0,6} plain text line with ordinary ASCII content for a throughput run of the terminal`n" -f $i } 65536
$color = Make-Chunk { param($i)
  $s = ''
  for ($w = 0; $w -lt 10; $w++) { $s += "$($E)[38;5;$((($i + $w) % 200) + 20)m$($words[($i + $w) % $words.Length])$($E)[0m " }
  $s + "`n" } 65536
$unicode = Make-Chunk { param($i) "{0,6} ╭─┬─╮ café naïve 日本語テキスト 한국어 Ελληνικά ✓ ✗ → ← │ ║ ▓▒░ ⠿⠷ $([char]0x2026)`n" -f $i } 65536

function Run([byte[]]$chunk, [int]$totalBytes) {
  $n = [math]::Ceiling($totalBytes / $chunk.Length)
  $clear = $utf8.GetBytes("$($E)[2J$($E)[H")
  $stdout.Write($clear, 0, $clear.Length)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  for ($k = 0; $k -lt $n; $k++) { $stdout.Write($chunk, 0, $chunk.Length) }
  $stdout.Flush()
  $sw.Stop()
  ($n * $chunk.Length / 1MB) / $sw.Elapsed.TotalSeconds
}

$result = [ordered]@{}
foreach ($w in @(@('plain', $plain, 16MB), @('color', $color, 8MB), @('unicode', $unicode, 8MB))) {
  [void](Run $w[1] 1MB)                        # warm-up
  $runs = 1..3 | ForEach-Object { Run $w[1] $w[2] }
  $sorted = $runs | Sort-Object
  $result[$w[0]] = [ordered]@{ runs = @($runs | ForEach-Object { [math]::Round($_, 2) }); median = [math]::Round($sorted[1], 2) }
}
$clear = $utf8.GetBytes("$($E)[2J$($E)[H"); $stdout.Write($clear, 0, $clear.Length)
$result | ConvertTo-Json -Depth 4 | Set-Content -Path $Out -Encoding UTF8
Write-Host "done: $Out"
