# Reelix Pro - hides the mouse pointer while it has not moved for a few seconds (during a recording).
# The pointer comes back as soon as the mouse moves, when this script ends, and when -Restore is passed.
param([double]$Seconds = 3, [int]$ParentPid = 0, [switch]$Restore)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class RxCur {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern IntPtr CreateCursor(IntPtr inst, int x, int y, int w, int h, byte[] andMask, byte[] xorMask);
  [DllImport("user32.dll")] public static extern bool SetSystemCursor(IntPtr cur, uint id);
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);
  static readonly uint[] Ids = { 32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651 };
  public static void Hide() {
    byte[] and = new byte[128], xor = new byte[128];
    for (int i = 0; i < and.Length; i++) and[i] = 0xFF;
    foreach (uint id in Ids) SetSystemCursor(CreateCursor(IntPtr.Zero, 0, 0, 32, 32, and, xor), id);
  }
  public static void Show() { SystemParametersInfo(0x57, 0, IntPtr.Zero, 0); }
}
"@
if ($Restore) { [RxCur]::Show(); exit 0 }
$hidden = $false; $last = New-Object RxCur+POINT; [RxCur]::GetCursorPos([ref]$last) | Out-Null; $still = [Diagnostics.Stopwatch]::StartNew()
try {
  while ($true) {
    Start-Sleep -Milliseconds 120
    if ($ParentPid -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { break }
    $p = New-Object RxCur+POINT; [RxCur]::GetCursorPos([ref]$p) | Out-Null
    if ($p.X -ne $last.X -or $p.Y -ne $last.Y) { $last = $p; $still.Restart(); if ($hidden) { [RxCur]::Show(); $hidden = $false } }
    elseif (-not $hidden -and $still.Elapsed.TotalSeconds -ge $Seconds) { [RxCur]::Hide(); $hidden = $true }
  }
} finally { [RxCur]::Show() }
