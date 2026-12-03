# Reelix Pro - record the sound of ONE app, or of everything EXCEPT one app (Windows 10 2004+ process loopback).
# Usage: appaudio.ps1 -ProcessId 1234 -Mode include|exclude -Out C:\...\sys.wav
# stdin commands: "pause", "resume", "stop". Writes 48 kHz 16-bit stereo WAV; silence is filled in so it stays in sync.
param([int]$ProcessId, [string]$Mode = 'include', [string]$Out)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace RxAudio {
  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAudioClient {
    [PreserveSig] int Initialize(int shareMode, uint streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    [PreserveSig] int GetBufferSize(out uint frames);
    [PreserveSig] int GetStreamLatency(out long latency);
    [PreserveSig] int GetCurrentPadding(out uint padding);
    [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, IntPtr closest);
    [PreserveSig] int GetMixFormat(out IntPtr format);
    [PreserveSig] int GetDevicePeriod(out long def, out long min);
    [PreserveSig] int Start();
    [PreserveSig] int Stop();
    [PreserveSig] int Reset();
    [PreserveSig] int SetEventHandle(IntPtr handle);
    [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
  }
  [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAudioCaptureClient {
    [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePos, out ulong qpcPos);
    [PreserveSig] int ReleaseBuffer(uint frames);
    [PreserveSig] int GetNextPacketSize(out uint frames);
  }
  [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IActivateAudioInterfaceAsyncOperation {
    [PreserveSig] int GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
  }
  [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IActivateAudioInterfaceCompletionHandler {
    void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op);
  }
  [ComImport, Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAgileObject { }

  [ComVisible(true)]
  public class Handler : IActivateAudioInterfaceCompletionHandler, IAgileObject {
    public readonly ManualResetEvent Done = new ManualResetEvent(false);
    public object Client; public int Hr;
    public void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op) {
      int hr; object o; op.GetActivateResult(out hr, out o); Hr = hr; Client = o; Done.Set();
    }
  }

  [StructLayout(LayoutKind.Sequential)] public struct ActivationParams { public int ActivationType; public uint TargetProcessId; public int LoopbackMode; }
  [StructLayout(LayoutKind.Sequential)] public struct Blob { public int Size; public IntPtr Data; }
  [StructLayout(LayoutKind.Sequential)] public struct PropVariant { public ushort vt; public ushort r1, r2, r3; public Blob blob; }
  [StructLayout(LayoutKind.Sequential, Pack = 2)] public struct WaveFormat { public ushort tag, channels; public uint rate, avgBytes; public ushort align, bits, cb; }

  public static class Capture {
    [DllImport("Mmdevapi.dll", ExactSpelling = true, PreserveSig = true)]
    static extern int ActivateAudioInterfaceAsync([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid iid, IntPtr parms,
      IActivateAudioInterfaceCompletionHandler handler, out IActivateAudioInterfaceAsyncOperation op);

    public static volatile bool Paused, Stopping;
    const int RATE = 48000, CH = 2, BYTES = 4;

    public static void Run(uint pid, bool exclude, string outPath) {
      var ap = new ActivationParams { ActivationType = 1, TargetProcessId = pid, LoopbackMode = exclude ? 1 : 0 };
      IntPtr apPtr = Marshal.AllocHGlobal(Marshal.SizeOf(ap)); Marshal.StructureToPtr(ap, apPtr, false);
      var pv = new PropVariant { vt = 65, blob = new Blob { Size = Marshal.SizeOf(ap), Data = apPtr } };
      IntPtr pvPtr = Marshal.AllocHGlobal(Marshal.SizeOf(pv)); Marshal.StructureToPtr(pv, pvPtr, false);
      var iid = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
      var h = new Handler(); IActivateAudioInterfaceAsyncOperation op;
      int hr = ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref iid, pvPtr, h, out op);
      if (hr != 0) throw new Exception("Per-app audio needs Windows 10 (version 2004) or newer. Code " + hr.ToString("X"));
      if (!h.Done.WaitOne(5000)) throw new Exception("Windows did not start per-app audio capture.");
      if (h.Hr != 0) throw new Exception("Per-app audio could not start. Code " + h.Hr.ToString("X"));
      var client = (IAudioClient)h.Client;

      var wf = new WaveFormat { tag = 1, channels = CH, rate = RATE, bits = 16, align = (ushort)BYTES, avgBytes = RATE * BYTES, cb = 0 };
      IntPtr wfPtr = Marshal.AllocHGlobal(Marshal.SizeOf(wf)); Marshal.StructureToPtr(wf, wfPtr, false);
      // shared, LOOPBACK | AUTOCONVERTPCM | SRC_DEFAULT_QUALITY, 1 s buffer
      hr = client.Initialize(0, 0x00020000 | 0x80000000 | 0x08000000, 10000000, 0, wfPtr, IntPtr.Zero);
      if (hr != 0) throw new Exception("Audio client init failed. Code " + hr.ToString("X"));
      var ccIid = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"); object cco;
      client.GetService(ref ccIid, out cco); var cap = (IAudioCaptureClient)cco;

      using (var fs = new FileStream(outPath, FileMode.Create, FileAccess.Write, FileShare.Read)) {
        var w = new BinaryWriter(fs);
        WriteHeader(w, 0);
        client.Start();
        var clock = Stopwatch.StartNew(); long pausedMs = 0, pauseAt = -1, written = 0;
        byte[] buf = new byte[RATE * BYTES], zero = new byte[RATE * BYTES / 10];
        while (!Stopping) {
          Thread.Sleep(10);
          if (Paused && pauseAt < 0) pauseAt = clock.ElapsedMilliseconds;
          if (!Paused && pauseAt >= 0) { pausedMs += clock.ElapsedMilliseconds - pauseAt; pauseAt = -1; }
          uint packet; cap.GetNextPacketSize(out packet);
          while (packet > 0) {
            IntPtr data; uint frames, flags; ulong dp, qp;
            if (cap.GetBuffer(out data, out frames, out flags, out dp, out qp) != 0) break;
            int n = (int)frames * BYTES;
            if (!Paused) {
              if (buf.Length < n) buf = new byte[n];
              if ((flags & 2) != 0) Array.Clear(buf, 0, n); else Marshal.Copy(data, buf, 0, n);
              w.Write(buf, 0, n); written += frames;
            }
            cap.ReleaseBuffer(frames); cap.GetNextPacketSize(out packet);
          }
          if (Paused) continue;
          // the app may be silent (no packets): fill with silence so audio and video stay in sync
          long expected = (clock.ElapsedMilliseconds - pausedMs) * RATE / 1000;
          while (expected - written > RATE / 10) { w.Write(zero, 0, zero.Length); written += zero.Length / BYTES; }
        }
        client.Stop();
        w.Flush(); fs.Seek(0, SeekOrigin.Begin); WriteHeader(w, written * BYTES); w.Flush();
      }
    }
    static void WriteHeader(BinaryWriter w, long dataBytes) {
      w.Write(new char[] { 'R', 'I', 'F', 'F' }); w.Write((uint)(36 + dataBytes)); w.Write(new char[] { 'W', 'A', 'V', 'E' });
      w.Write(new char[] { 'f', 'm', 't', ' ' }); w.Write(16u); w.Write((ushort)1); w.Write((ushort)CH); w.Write((uint)RATE);
      w.Write((uint)(RATE * BYTES)); w.Write((ushort)BYTES); w.Write((ushort)16);
      w.Write(new char[] { 'd', 'a', 't', 'a' }); w.Write((uint)dataBytes);
    }
  }
}
"@

# stdin reader on a background runspace so commands arrive while capturing
$rs = [runspacefactory]::CreateRunspace(); $rs.Open()
$ps = [powershell]::Create(); $ps.Runspace = $rs
[void]$ps.AddScript({
  while ($true) {
    $l = [Console]::In.ReadLine()
    if ($null -eq $l -or $l -eq 'stop') { [RxAudio.Capture]::Stopping = $true; break }
    if ($l -eq 'pause') { [RxAudio.Capture]::Paused = $true }
    if ($l -eq 'resume') { [RxAudio.Capture]::Paused = $false }
  }
})
[void]$ps.BeginInvoke()

try {
  [Console]::Out.WriteLine('started')
  [RxAudio.Capture]::Run([uint32]$ProcessId, ($Mode -eq 'exclude'), $Out)
  [Console]::Out.WriteLine('done')
} catch {
  [Console]::Out.WriteLine('error: ' + $_.Exception.Message)
  exit 1
}
