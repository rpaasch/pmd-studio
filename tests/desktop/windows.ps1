# Tests the portable Windows program the way a person would use it:
# open a file, type, save with Ctrl+S, make a PDF with Ctrl+P through the
# real save dialog. Screenshots and results go to $Out.
param(
  [Parameter(Mandatory)] [string] $Exe,
  [Parameter(Mandatory)] [string] $Fixture,
  [Parameter(Mandatory)] [string] $Out
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public struct RECT { public int Left, Top, Right, Bottom; }
  public static void Click(int x, int y) { SetCursorPos(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
}
"@

$results = [ordered]@{}
function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
function Keys($k) { [System.Windows.Forms.SendKeys]::SendWait($k); Start-Sleep -Milliseconds 300 }

$work = Join-Path $env:RUNNER_TEMP "pmdtest"
New-Item -ItemType Directory -Force -Path $work | Out-Null
$doc = Join-Path $work "faktura.pmd"
Copy-Item $Fixture $doc -Force
$before = Get-Content $doc -Raw -Encoding UTF8

$results.screen = "{0}x{1}" -f [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width, [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height
$p = Start-Process -FilePath $Exe -ArgumentList "`"$doc`"" -PassThru
Start-Sleep -Seconds 25
$p.Refresh()
$results.running = -not $p.HasExited
$h = $p.MainWindowHandle
$results.window = $h -ne [IntPtr]::Zero
$results.title = $p.MainWindowTitle
Shot "01-start"
if (-not $results.window) { $results | ConvertTo-Json | Set-Content (Join-Path $Out "results.json"); throw "Programmet viste intet vindue" }

[W]::ShowWindow($h, 3) | Out-Null   # maximise, so positions are predictable
Start-Sleep -Seconds 3
[W]::SetForegroundWindow($h) | Out-Null
$r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null
Shot "02-maksimeret"

# Click in the text editor (left column, under the toolbar and the tabs), go
# to the end, type, save in place with Ctrl+S.
[W]::Click($r.Left + 260, $r.Top + 330)
Start-Sleep -Milliseconds 500
Keys "^{END}"
Keys "{ENTER}{ENTER}Testet paa Windows."
Start-Sleep -Seconds 2
Keys "^s"
Start-Sleep -Seconds 3
Shot "03-gemt"
$after = Get-Content $doc -Raw -Encoding UTF8
$results.saved = ($after -ne $before) -and ($after -match "Testet paa Windows")

# Ctrl+P: the PDF goes through the real Windows save dialog.
$pdf = Join-Path $work "faktura-windows.pdf"
Keys "^p"
Start-Sleep -Seconds 6
Shot "04-gem-dialog"
Keys "^a"
Keys $pdf
Keys "{ENTER}"
Start-Sleep -Seconds 6
Shot "05-efter-pdf"
$results.pdf = $false
# What a portable program leaves behind: files next to the .exe, and folders
# in the user's profile named after it.

if (Test-Path $pdf) { $results.pdf = ([System.IO.File]::ReadAllBytes($pdf)[0..3] -join ",") -eq "37,80,68,70" }
if (Test-Path $pdf) { Copy-Item $pdf $Out }
Copy-Item $doc (Join-Path $Out "faktura-efter-gem.pmd")

$p.Refresh(); $results.still_running = -not $p.HasExited
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$exeDir = Split-Path $Exe
$results.next_to_exe = @(Get-ChildItem -Force $exeDir | ForEach-Object { $_.Name })
$results.in_profile = @(Get-ChildItem -Force -Directory $env:LOCALAPPDATA, $env:APPDATA -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match "pmd|neutralino|webview" } | ForEach-Object { $_.FullName })
$results | ConvertTo-Json | Tee-Object -FilePath (Join-Path $Out "results.json")
if (-not ($results.saved -and $results.pdf)) { exit 1 }
