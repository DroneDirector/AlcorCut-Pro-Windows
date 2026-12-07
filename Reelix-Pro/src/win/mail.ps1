# Reelix Pro - opens a new e-mail in the PC's mail program (Outlook, Thunderbird, ...) with a file attached,
# using Windows Simple MAPI. Exit code 0 = the mail window opened (or was sent), anything else = no MAPI mail program.
param([string]$To, [string]$Subject, [string]$Body, [string]$File)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class RxMapi {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public class MapiMessage { public int reserved; public string subject; public string noteText; public string messageType; public string dateReceived; public string conversationID; public int flags; public IntPtr originator; public int recipCount; public IntPtr recips; public int fileCount; public IntPtr files; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public class MapiRecipDesc { public int reserved; public int recipClass; public string name; public string address; public int eIDSize; public IntPtr entryID; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public class MapiFileDesc { public int reserved; public int flags; public int position; public string path; public string name; public IntPtr type; }
  [DllImport("MAPI32.DLL", CharSet = CharSet.Ansi)] static extern int MAPISendMail(IntPtr session, IntPtr hwnd, MapiMessage message, int flags, int reserved);
  public static int Send(string to, string subject, string body, string file) {
    var m = new MapiMessage(); m.subject = subject; m.noteText = body;
    var r = new MapiRecipDesc(); r.recipClass = 1; r.name = to; r.address = "SMTP:" + to;
    m.recipCount = 1; m.recips = Marshal.AllocHGlobal(Marshal.SizeOf(r)); Marshal.StructureToPtr(r, m.recips, false);
    if (!String.IsNullOrEmpty(file)) {
      var f = new MapiFileDesc(); f.position = -1; f.path = file; f.name = System.IO.Path.GetFileName(file);
      m.fileCount = 1; m.files = Marshal.AllocHGlobal(Marshal.SizeOf(f)); Marshal.StructureToPtr(f, m.files, false);
    }
    try { return MAPISendMail(IntPtr.Zero, IntPtr.Zero, m, 0x1 | 0x8, 0); }   // MAPI_LOGON_UI | MAPI_DIALOG: show the mail so the user can send it
    finally { Marshal.FreeHGlobal(m.recips); if (m.files != IntPtr.Zero) Marshal.FreeHGlobal(m.files); }
  }
}
"@
try { $rc = [RxMapi]::Send($To, $Subject, $Body, $File); exit $(if ($rc -eq 0 -or $rc -eq 1) { 0 } else { 10 + $rc }) } catch { exit 99 }
