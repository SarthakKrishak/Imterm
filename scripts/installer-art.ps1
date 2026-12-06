<#
  Draws the installer artwork in the website's style: indigo, the Termium logo, and hand-drawn
  (sketch) strokes. Rendered at 2x so it stays sharp on high-DPI screens (NSIS scales it down).
    powershell -ExecutionPolicy Bypass -File scripts\installer-art.ps1
  Writes src-tauri/windows/installer-sidebar.bmp (Welcome/Finish pages) and installer-header.bmp.
#>
param([string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'src-tauri\windows'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$rng = New-Object System.Random 7   # fixed seed: the same drawing every run

function RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath; $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure(); $p
}
function J([float]$v, [float]$amt) { $v + ($rng.NextDouble() * 2 - 1) * $amt }
# A pencil stroke: two slightly different bezier passes between the points, like rough.js.
function Sketch($g, $pen, [float]$x1, [float]$y1, [float]$x2, [float]$y2, [float]$wobble = 2) {
  foreach ($pass in 1, 2) {
    $mx = ($x1 + $x2) / 2; $my = ($y1 + $y2) / 2
    $g.DrawBezier($pen, (J $x1 $wobble), (J $y1 $wobble), (J ($x1 * 0.6 + $mx * 0.4) $wobble), (J ($y1 * 0.6 + $my * 0.4) ($wobble * 1.5)),
      (J ($x2 * 0.6 + $mx * 0.4) $wobble), (J ($y2 * 0.6 + $my * 0.4) ($wobble * 1.5)), (J $x2 $wobble), (J $y2 $wobble))
  }
}
function SketchBox($g, $pen, [float]$x, [float]$y, [float]$w, [float]$h) {
  Sketch $g $pen $x $y ($x + $w) $y; Sketch $g $pen ($x + $w) $y ($x + $w) ($y + $h)
  Sketch $g $pen ($x + $w) ($y + $h) $x ($y + $h); Sketch $g $pen $x ($y + $h) $x $y
}
function Logo($g, [float]$x, [float]$y, [float]$s, $tile, $ink) {
  $k = $s / 64
  $g.FillPath((New-Object System.Drawing.SolidBrush $tile), (RoundRect $x $y $s $s (15 * $k)))
  $pen = New-Object System.Drawing.Pen($ink, (6 * $k)); $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
  $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF(($x + 16.5 * $k), ($y + 21.5 * $k))), (New-Object System.Drawing.PointF(($x + 28 * $k), ($y + 32 * $k))), (New-Object System.Drawing.PointF(($x + 16.5 * $k), ($y + 42.5 * $k)))))
  $b = New-Object System.Drawing.SolidBrush $ink
  # the "t": stem, crossbar and foot, as in src-tauri/icons/source.svg
  $g.FillPath($b, (RoundRect ($x + 38.8 * $k) ($y + 14 * $k) (7.4 * $k) (31 * $k) (2 * $k)))
  $g.FillPath($b, (RoundRect ($x + 33 * $k) ($y + 22.4 * $k) (19 * $k) (6.4 * $k) (2 * $k)))
  $g.FillPath($b, (RoundRect ($x + 38.8 * $k) ($y + 38.6 * $k) (13.4 * $k) (6.4 * $k) (2 * $k)))
}
function Save($bmp, $name) {
  $out = New-Object System.Drawing.Bitmap($bmp.Width, $bmp.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($out); $g.DrawImage($bmp, 0, 0, $bmp.Width, $bmp.Height); $g.Dispose()
  $out.Save((Join-Path $OutDir $name), [System.Drawing.Imaging.ImageFormat]::Bmp); $out.Dispose()
}
$C = { param($a, $r, $g, $b) [System.Drawing.Color]::FromArgb($a, $r, $g, $b) }
$white = [System.Drawing.Color]::White

# ── Side panel (Welcome and Finish), 2x of 164x314 ──────────────────────────────────
$W = 328; $H = 628
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
$rect = New-Object System.Drawing.Rectangle 0, 0, $W, $H
$g.FillRectangle((New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, (& $C 255 96 106 255), (& $C 255 52 61 205), 90)), $rect)
# graph paper, very faint, like the website's hero
$grid = New-Object System.Drawing.Pen((& $C 22 255 255 255), 1)
for ($x = 0; $x -le $W; $x += 32) { $g.DrawLine($grid, $x, 0, $x, $H) }
for ($y = 0; $y -le $H; $y += 32) { $g.DrawLine($grid, 0, $y, $W, $y) }

Logo $g 44 64 104 $white (& $C 255 63 72 224)
$title = New-Object System.Drawing.Font('Segoe UI Semibold', 40, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$body = New-Object System.Drawing.Font('Segoe UI', 21, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$g.DrawString('Termium', $title, (New-Object System.Drawing.SolidBrush $white), 38, 196)
# hand-drawn underline under the name
$pencil = New-Object System.Drawing.Pen((& $C 235 255 255 255), 3.2); $pencil.StartCap = 'Round'; $pencil.EndCap = 'Round'
Sketch $g $pencil 44 254 196 250 2.2
$g.DrawString("The terminal for`ncoding agents.", $body, (New-Object System.Drawing.SolidBrush (& $C 225 255 255 255)), 42, 272)

# a pencil-drawn terminal window with an agent at work
$soft = New-Object System.Drawing.Pen((& $C 150 255 255 255), 2.2); $soft.StartCap = 'Round'; $soft.EndCap = 'Round'
SketchBox $g $soft 40 384 248 164
Sketch $g $soft 40 412 288 412 1.4
foreach ($cx in 58, 76, 94) { $g.DrawEllipse($soft, $cx - 4, 394, 8, 8) }
$ink = New-Object System.Drawing.Pen((& $C 120 255 255 255), 4); $ink.StartCap = 'Round'; $ink.EndCap = 'Round'
foreach ($row in @(@(436, 150), @(462, 110), @(488, 170), @(514, 90))) { Sketch $g $ink 66 $row[0] (66 + $row[1]) $row[0] 1.2 }
Sketch $g $soft 56 432 62 436 0.8; Sketch $g $soft 62 436 56 440 0.8   # the prompt chevron
# a doodled sparkle
$spark = New-Object System.Drawing.Pen((& $C 230 255 255 255), 2.6); $spark.StartCap = 'Round'; $spark.EndCap = 'Round'
Sketch $g $spark 270 346 270 374 1; Sketch $g $spark 256 360 284 360 1
$small = New-Object System.Drawing.Font('Segoe UI', 18, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$g.DrawString('Windows 10 & 11', $small, (New-Object System.Drawing.SolidBrush (& $C 160 255 255 255)), 42, 580)
$g.Dispose()
Save $bmp 'installer-sidebar.bmp'
$bmp.Save((Join-Path $env:TEMP 'termium-installer-sidebar-preview.png'))

# ── Header (Install folder, Start menu, Installing), 2x of 150x57 ──────────────────────
$W = 300; $H = 114
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
$g.Clear($white)
Logo $g 26 25 64 (& $C 255 79 90 242) $white
$name = New-Object System.Drawing.Font('Segoe UI Semibold', 30, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$g.DrawString('Termium', $name, (New-Object System.Drawing.SolidBrush (& $C 255 17 17 20)), 104, 30)
$under = New-Object System.Drawing.Pen((& $C 255 74 85 240), 2.6); $under.StartCap = 'Round'; $under.EndCap = 'Round'
Sketch $g $under 110 80 214 77 1.6
$g.Dispose()
Save $bmp 'installer-header.bmp'
$bmp.Save((Join-Path $env:TEMP 'termium-installer-header-preview.png'))
'installer artwork written to ' + $OutDir
