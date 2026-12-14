# Reelix Pro - small Windows helper, kept running in the background.
# Reads one JSON request per line on stdin, answers one JSON line on stdout.
#   {"id":1,"cmd":"fg"}                         -> active window title + process
#   {"id":2,"cmd":"scroll","x":100,"y":200,"clicks":5}
#   {"id":3,"cmd":"ocr","path":"C:\\...\\a.png"}  -> recognised text (Windows OCR, offline)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class RxWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
  // On-screen rectangles (physical pixels) of every visible window that belongs to one of these processes
  public static System.Collections.Generic.List<int[]> Rects(uint[] pids) {
    var res = new System.Collections.Generic.List<int[]>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) < 0) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4); if (cloaked != 0) return true;
      RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r);
      if (r.Right - r.Left > 40 && r.Bottom - r.Top > 40) res.Add(new int[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top });
      return true;
    }, IntPtr.Zero);
    return res;
  }
  // Every real, visible top-level window: "pid<TAB>title". Minimised, cloaked, tiny and title-less windows are left out.
  public static System.Collections.Generic.List<string> WinList() {
    var res = new System.Collections.Generic.List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4); if (cloaked != 0) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      string t = sb.ToString(); if (t.Length == 0) return true;
      RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r);
      if (r.Right - r.Left < 100 || r.Bottom - r.Top < 60) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      res.Add(pid.ToString() + "\t" + t);
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
"@
[RxWin]::SetProcessDPIAware() | Out-Null

$ocrReady = $false
function Init-Ocr {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $script:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
  [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime] | Out-Null
  $script:ocrReady = $true
}
function Await($op, $type) { $t = $script:asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }

function Do-Ocr($path) {
  if (-not $script:ocrReady) { Init-Ocr }
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $engine) { throw 'No OCR language installed in Windows' }
  $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  $stream.Dispose()
  return (($res.Lines | ForEach-Object { $_.Text }) -join "`n")
}

function Do-OcrBoxes($path) {
  if (-not $script:ocrReady) { Init-Ocr }
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $engine) { throw 'No OCR language installed in Windows' }
  $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  $stream.Dispose()
  $li = 0
  foreach ($ln in $res.Lines) {
    foreach ($w in $ln.Words) { $r = $w.BoundingRect; @{ t = $w.Text; l = $li; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height } }
    $li++
  }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim() -eq '') { continue }
  $id = 0
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    $data = $null
    switch ($req.cmd) {
      'fg' {
        $h = [RxWin]::GetForegroundWindow(); $sb = New-Object Text.StringBuilder 512
        [RxWin]::GetWindowText($h, $sb, 512) | Out-Null
        $procId = 0; [RxWin]::GetWindowThreadProcessId($h, [ref]$procId) | Out-Null
        $pname = ''; try { $pname = (Get-Process -Id $procId).ProcessName } catch {}
        $data = @{ title = $sb.ToString(); process = $pname }
      }
      'scroll' {
        # x/y below 0 mean "scroll where the mouse already is" so the user keeps control of the cursor
        if (([int]$req.x -ge 0) -and ([int]$req.y -ge 0)) { [RxWin]::SetCursorPos([int]$req.x, [int]$req.y) | Out-Null }
        # horiz: scroll sideways (MOUSEEVENTF_HWHEEL 0x1000, +120 = right) instead of down (MOUSEEVENTF_WHEEL 0x0800, -120)
        if ([int]$req.horiz -eq 1) {
          for ($i = 0; $i -lt [int]$req.clicks; $i++) { [RxWin]::mouse_event(0x1000, 0, 0, 120, [UIntPtr]::Zero); Start-Sleep -Milliseconds 15 }
        } else {
          for ($i = 0; $i -lt [int]$req.clicks; $i++) { [RxWin]::mouse_event(0x0800, 0, 0, -120, [UIntPtr]::Zero); Start-Sleep -Milliseconds 15 }
        }
        $data = @{ done = $true }
      }
      'ocr' { $data = @{ text = (Do-Ocr $req.path) } }
      'ocrboxes' { $data = @{ words = @(Do-OcrBoxes $req.path) } }
      'apps' {
        # apps with a window (for "record only this app's sound")
        $data = @{ apps = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Id -ne $PID } | Sort-Object ProcessName -Unique | ForEach-Object { @{ name = $_.ProcessName; title = $_.MainWindowTitle } }) }
      }
      'rootpid' {
        # the top process of an app (e.g. the main Discord.exe), so its child processes are included too
        $procs = @(Get-CimInstance Win32_Process -Filter ("Name='" + ($req.name -replace "'", "''") + ".exe'"))
        $ids = $procs | ForEach-Object { $_.ProcessId }
        $root = $procs | Where-Object { $ids -notcontains $_.ParentProcessId } | Select-Object -First 1
        if (-not $root) { $root = $procs | Select-Object -First 1 }
        $data = @{ pid = if ($root) { [int]$root.ProcessId } else { 0 } }
      }
      'winrect' {
        # the on-screen rectangle (physical pixels, without the shadow) of the window with this title
        $t = [string]$req.title
        $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq $t } | Select-Object -First 1
        if (-not $p) { $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$t*" } | Select-Object -First 1 }
        # browsers and many apps change their title with the page or file: fall back to the same app's window,
        # found by the app name at the end of the title ("... - Microsoft Edge") or by the remembered program name
        if (-not $p -and $t -match ' [-–—] ([^-–—]+)$') { $app = $Matches[1].Trim(); $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "* - $app" } | Select-Object -First 1 }
        if (-not $p -and $req.process) { $p = Get-Process -Name ([string]$req.process) -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }
        if (-not $p) { $data = @{ found = $false } }
        else {
          $h = $p.MainWindowHandle
          if ([RxWin]::IsIconic($h)) { [RxWin]::ShowWindow($h, 9) | Out-Null; Start-Sleep -Milliseconds 350 }
          if ($req.front) { [RxWin]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 200 }
          $r = New-Object RxWin+RECT
          if ([RxWin]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) -ne 0) { [RxWin]::GetWindowRect($h, [ref]$r) | Out-Null }
          $data = @{ found = $true; x = $r.Left; y = $r.Top; w = $r.Right - $r.Left; h = $r.Bottom - $r.Top; process = $p.ProcessName; title = $p.MainWindowTitle }
        }
      }
      'windows' {
        $skip = @('Program Manager', 'Windows Input Experience', 'Microsoft Text Input Application', 'Reelix Pro')
        $seen = @{}
        $data = @{ windows = @([RxWin]::WinList() | ForEach-Object {
          $i = $_.IndexOf([char]9); if ($i -lt 1) { return }
          $wpid = [int]$_.Substring(0, $i); $title = $_.Substring($i + 1)
          if ($skip -contains $title) { return }
          $proc = (Get-Process -Id $wpid -ErrorAction SilentlyContinue).ProcessName
          if (-not $proc -or $proc -eq 'Reelix Pro') { return }
          $key = "$title|$proc"; if ($seen.ContainsKey($key)) { return }; $seen[$key] = 1
          @{ title = $title; process = $proc }
        } | Where-Object { $_ }) }
      }
      'privrects' {
        # windows of the user's private apps, so they can be blurred or covered in captures
        $names = @($req.names | ForEach-Object { ([string]$_) -replace '\.exe$', '' })
        $pids = [uint32[]]@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $names -contains $_.ProcessName } | ForEach-Object { [uint32]$_.Id })
        $list = if ($pids.Count) { [RxWin]::Rects($pids) } else { @() }
        $data = @{ rects = @($list | ForEach-Object { @{ x = $_[0]; y = $_[1]; w = $_[2]; h = $_[3] } }) }
      }
      'gpu' {
        $smp = (Get-Counter '\GPU Engine(*)\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples
        $g = ($smp | Where-Object { $_.InstanceName -like '*engtype_3D*' } | Measure-Object -Property CookedValue -Sum).Sum
        $e = ($smp | Where-Object { $_.InstanceName -like '*engtype_VideoEncode*' } | Measure-Object -Property CookedValue -Sum).Sum
        $data = @{ gpu = [math]::Min(100, [math]::Round([double]$g)); enc = [math]::Min(100, [math]::Round([double]$e)) }
      }
      default { throw "unknown command" }
    }
    [Console]::Out.WriteLine((@{ id = $id; ok = $true; data = $data } | ConvertTo-Json -Compress -Depth 6))
  } catch {
    [Console]::Out.WriteLine((@{ id = $id; ok = $false; error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
