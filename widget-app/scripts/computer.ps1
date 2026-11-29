param(
  [Parameter(Mandatory=$true)][string]$Action,
  [string]$Json = '{}'
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$argsObj = @{}
if ($Json -and $Json.Trim()) {
  $parsed = $Json | ConvertFrom-Json
  if ($parsed) { $parsed.PSObject.Properties | ForEach-Object { $argsObj[$_.Name] = $_.Value } }
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
try { Add-Type -AssemblyName UIAutomationClient } catch {}
try { Add-Type -AssemblyName UIAutomationTypes } catch {}

if (-not ('ZsWin' -as [type])) {
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ZsWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
}

function Get-Win {
  param([string]$Title, [int]$ProcId)
  $list = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
    [pscustomobject]@{ pid = $_.Id; process = $_.ProcessName; title = $_.MainWindowTitle; handle = [int64]$_.MainWindowHandle }
  }
  if ($ProcId -gt 0) { return $list | Where-Object { $_.pid -eq $ProcId } | Select-Object -First 1 }
  if ($Title) {
    $hit = $list | Where-Object { $_.title -like "*$Title*" } | Select-Object -First 1
    if ($hit) { return $hit }
  }
  return $list | Sort-Object { $_.title } | Select-Object -First 1
}
function Get-Rect {
  param([int64]$Handle)
  $r = New-Object ZsWin+RECT
  [void][ZsWin]::GetWindowRect([IntPtr]$Handle, [ref]$r)
  return [pscustomobject]@{ x = $r.Left; y = $r.Top; w = ($r.Right - $r.Left); h = ($r.Bottom - $r.Top) }
}

$result = $null
switch ($Action) {
  'list_windows' {
    $result = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
      [pscustomobject]@{ pid = $_.Id; process = $_.ProcessName; title = $_.MainWindowTitle; handle = [int64]$_.MainWindowHandle }
    } | Sort-Object title
  }
  'foreground' {
    $h = [ZsWin]::GetForegroundWindow()
    $p = Get-Process | Where-Object { $_.MainWindowHandle -eq $h } | Select-Object -First 1
    $result = [pscustomobject]@{ handle = [int64]$h; pid = $p.Id; process = $p.ProcessName; title = $p.MainWindowTitle }
  }
  'focus' {
    $w = Get-Win -Title $argsObj.title -ProcId ([int]$argsObj.pid)
    if (-not $w) { throw '未找到窗口' }
    [void][ZsWin]::ShowWindow([IntPtr]$w.handle, 9)
    [void][ZsWin]::SetForegroundWindow([IntPtr]$w.handle)
    Start-Sleep -Milliseconds 250
    $result = [pscustomobject]@{ ok = $true; pid = $w.pid; title = $w.title; handle = $w.handle }
  }
  'screenshot' {
    $path = [string]$argsObj.path
    if (-not $path) { $path = Join-Path $env:TEMP ('zs-shot-' + [DateTimeOffset]::Now.ToUnixTimeMilliseconds() + '.png') }
    if ($argsObj.window) {
      $w = Get-Win -Title $argsObj.window -ProcId ([int]$argsObj.pid)
      if (-not $w) { throw '未找到窗口' }
      $r = Get-Rect $w.handle
      $bmp = New-Object Drawing.Bitmap $r.w, $r.h
      $g = [Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($r.x, $r.y, 0, 0, $bmp.Size)
    } else {
      $b = [Windows.Forms.SystemInformation]::VirtualScreen
      $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
      $g = [Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    }
    $bmp.Save($path, [Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    $result = [pscustomobject]@{ ok = $true; path = $path }
  }
  'uia' {
    $w = Get-Win -Title $argsObj.window -ProcId ([int]$argsObj.pid)
    if (-not $w) { throw '未找到窗口' }
    if (-not ('Windows.Automation.AutomationElement' -as [type])) { throw 'UIAutomation 不可用' }
    $root = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$w.handle)
    $maxDepth = if ($argsObj.depth) { [int]$argsObj.depth } else { 4 }
    $maxNodes = if ($argsObj.limit) { [int]$argsObj.limit } else { 250 }
    $out = New-Object System.Collections.ArrayList
    function Walk($el, $d) {
      if ($out.Count -ge $maxNodes -or $d -gt $maxDepth) { return }
      try {
        $c = $el.Current
        $r = $c.BoundingRectangle
        [void]$out.Add([pscustomobject]@{
          depth = $d; name = $c.Name; type = $c.ControlType.ProgrammaticName.Replace('ControlType.','');
          id = $c.AutomationId; cls = $c.ClassName; enabled = $c.IsEnabled;
          x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height
        })
      } catch { return }
      $child = [Windows.Automation.TreeWalker]::ControlViewWalker.GetFirstChild($el)
      while ($child -ne $null) {
        Walk $child ($d + 1)
        $child = [Windows.Automation.TreeWalker]::ControlViewWalker.GetNextSibling($child)
      }
    }
    Walk $root 0
    $result = [pscustomobject]@{ ok = $true; window = [pscustomobject]@{ pid = $w.pid; title = $w.title }; nodes = $out }
  }
  'invoke' {
    $w = Get-Win -Title $argsObj.window -ProcId ([int]$argsObj.pid)
    if (-not $w) { throw '未找到窗口' }
    $root = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$w.handle)
    $cond = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, [string]$argsObj.name)
    $el = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $cond)
    if (-not $el) { throw ('未找到控件 ' + $argsObj.name) }
    $pat = $el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
    $pat.Invoke()
    $result = [pscustomobject]@{ ok = $true; invoked = $argsObj.name }
  }
  'click' {
    $x = [int]$argsObj.x; $y = [int]$argsObj.y
    if ($argsObj.window) { $w = Get-Win -Title $argsObj.window; if ($w) { [void][ZsWin]::SetForegroundWindow([IntPtr]$w.handle); Start-Sleep -Milliseconds 200 } }
    [void][ZsWin]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 80
    $down = 0x0002; $up = 0x0004
    if ($argsObj.button -eq 'right') { $down = 0x0008; $up = 0x0010 }
    if ($argsObj.button -eq 'middle') { $down = 0x0020; $up = 0x0040 }
    [ZsWin]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
    [ZsWin]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
    if ($argsObj.double) { Start-Sleep -Milliseconds 90; [ZsWin]::mouse_event($down,0,0,0,[UIntPtr]::Zero); [ZsWin]::mouse_event($up,0,0,0,[UIntPtr]::Zero) }
    $result = [pscustomobject]@{ ok = $true; x = $x; y = $y }
  }
  'move' {
    [void][ZsWin]::SetCursorPos([int]$argsObj.x, [int]$argsObj.y)
    $result = [pscustomobject]@{ ok = $true; x = $argsObj.x; y = $argsObj.y }
  }
  'scroll' {
    if ($argsObj.x -ne $null) { [void][ZsWin]::SetCursorPos([int]$argsObj.x, [int]$argsObj.y) }
    $delta = if ($argsObj.delta) { [int]$argsObj.delta } else { 120 }
    [ZsWin]::mouse_event(0x0800, 0, 0, [uint32]$delta, [UIntPtr]::Zero)
    $result = [pscustomobject]@{ ok = $true; delta = $delta }
  }
  'drag' {
    $x1=[int]$argsObj.x1; $y1=[int]$argsObj.y1; $x2=[int]$argsObj.x2; $y2=[int]$argsObj.y2
    [void][ZsWin]::SetCursorPos($x1,$y1); Start-Sleep -Milliseconds 80
    [ZsWin]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero)
    for ($i=1; $i -le 12; $i++) { $x=$x1+([int](($x2-$x1)*$i/12)); $y=$y1+([int](($y2-$y1)*$i/12)); [void][ZsWin]::SetCursorPos($x,$y); Start-Sleep -Milliseconds 25 }
    [ZsWin]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero)
    $result = [pscustomobject]@{ ok = $true; from = "$x1,$y1"; to = "$x2,$y2" }
  }
  'type' {
    if ($argsObj.window) { $w = Get-Win -Title $argsObj.window; if ($w) { [void][ZsWin]::SetForegroundWindow([IntPtr]$w.handle); Start-Sleep -Milliseconds 250 } }
    $text = [string]$argsObj.text
    [Windows.Forms.Clipboard]::SetText($text)
    Start-Sleep -Milliseconds 120
    [Windows.Forms.SendKeys]::SendWait('^v')
    $result = [pscustomobject]@{ ok = $true; length = $text.Length }
  }
  'key' {
    if ($argsObj.window) { $w = Get-Win -Title $argsObj.window; if ($w) { [void][ZsWin]::SetForegroundWindow([IntPtr]$w.handle); Start-Sleep -Milliseconds 200 } }
    $combo = [string]$argsObj.combo
    $parts = $combo -split '\+'
    $seq = ''
    foreach ($p in $parts) {
      switch ($p.ToLower()) {
        'ctrl' { $seq += '^' } 'control' { $seq += '^' }
        'alt' { $seq += '%' } 'shift' { $seq += '+' }
        'enter' { $seq += '{ENTER}' } 'tab' { $seq += '{TAB}' } 'esc' { $seq += '{ESC}' } 'escape' { $seq += '{ESC}' }
        'space' { $seq += ' ' } 'backspace' { $seq += '{BACKSPACE}' } 'delete' { $seq += '{DELETE}' }
        'up' { $seq += '{UP}' } 'down' { $seq += '{DOWN}' } 'left' { $seq += '{LEFT}' } 'right' { $seq += '{RIGHT}' }
        default { $seq += $p }
      }
    }
    [Windows.Forms.SendKeys]::SendWait($seq)
    $result = [pscustomobject]@{ ok = $true; combo = $combo }
  }
  default { throw ('未知动作 ' + $Action) }
}
$result | ConvertTo-Json -Depth 8 -Compress
