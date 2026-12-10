# Reelix Pro - clean desktop while recording.
#   -Hide : hides the desktop icons and holds back Windows notifications (pop-ups), and remembers how it was
#   -Show : puts everything back exactly as it was
param([switch]$Hide, [switch]$Show, [string]$StateFile)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class RxDesk {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string n);
  [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string n);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  // the window that holds the desktop icons (under Progman, or under a WorkerW when a wallpaper slideshow runs)
  public static IntPtr Icons() {
    IntPtr view = FindWindowEx(FindWindowEx(FindWindow("Progman", null), IntPtr.Zero, "SHELLDLL_DefView", null), IntPtr.Zero, "SysListView32", null);
    if (view != IntPtr.Zero) return view;
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { IntPtr dv = FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null); if (dv != IntPtr.Zero) { found = FindWindowEx(dv, IntPtr.Zero, "SysListView32", null); return false; } return true; }, IntPtr.Zero);
    return found;
  }
}
"@
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'
$name = 'ToastEnabled'
if ($Hide) {
  $icons = [RxDesk]::Icons()
  $wasVisible = if ($icons -ne [IntPtr]::Zero) { [RxDesk]::IsWindowVisible($icons) } else { $false }
  $old = (Get-ItemProperty -Path $key -Name $name -ErrorAction SilentlyContinue).$name
  @{ icons = $wasVisible; toasts = $old } | ConvertTo-Json | Set-Content -Path $StateFile -Encoding UTF8
  if ($icons -ne [IntPtr]::Zero) { [RxDesk]::ShowWindow($icons, 0) | Out-Null }
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name $name -Value 0 -Type DWord
}
if ($Show) {
  $st = $null; try { $st = Get-Content -Path $StateFile -Raw | ConvertFrom-Json } catch {}
  $icons = [RxDesk]::Icons()
  if ($icons -ne [IntPtr]::Zero -and (-not $st -or $st.icons)) { [RxDesk]::ShowWindow($icons, 5) | Out-Null }
  if ($st -and $null -ne $st.toasts) { Set-ItemProperty -Path $key -Name $name -Value ([int]$st.toasts) -Type DWord }
  else { Remove-ItemProperty -Path $key -Name $name -ErrorAction SilentlyContinue }
  Remove-Item -Path $StateFile -Force -ErrorAction SilentlyContinue
}
