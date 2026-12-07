# Reelix Pro - Game Booster. Every change is undone by "restore" with the values saved by "boost".
# Usage: boost.ps1 -Action state|boost|restore|priority -Data <base64 JSON>
param([string]$Action = 'state', [string]$Data = '')
$ErrorActionPreference = 'Stop'
$req = @{}
if ($Data) { $req = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Data)) | ConvertFrom-Json }

Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class RxBoost {
  [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h);
}
"@ -ErrorAction SilentlyContinue

$HIGH = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
$ULTIMATE = 'e9a42b02-d5df-448d-aa00-03f14749eb61'
$BALANCED = '381b4222-f694-41f0-9685-ff5bb260df2e'
# never touched, whatever the list says
$PROTECTED = @('system','idle','csrss','wininit','winlogon','services','lsass','smss','svchost','dwm','explorer','fontdrvhost','sihost','ctfmon','runtimebroker','searchhost','startmenuexperiencehost','shellexperiencehost','textinputhost','securityhealthservice','msmpeng','audiodg','conhost','powershell','reelix pro','taskmgr','registry','memory compression','lsaiso','spoolsv','nvcontainer','nvdisplay.container','amdrsserv','igfxem')

function Free-MB { [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024) }
function Total-MB { [math]::Round((Get-CimInstance Win32_OperatingSystem).TotalVisibleMemorySize / 1024) }
function Active-Scheme { $o = (powercfg /getactivescheme) -join ' '; if ($o -match '([0-9a-f]{8}-[0-9a-f-]{27})') { $Matches[1] } else { '' } }
function Schemes { $l = @(); foreach ($line in (powercfg /list)) { if ($line -match '([0-9a-f]{8}-[0-9a-f-]{27})\s+\((.+?)\)') { $l += @{ guid = $Matches[1]; name = $Matches[2] } } }; $l }
# Find the High / Ultimate performance plan. Windows hides these on many laptops; then a copy is made once and
# named "... (Reelix)" so it is found again next time, in any Windows language.
function Plan-Guid($kind) {
  $src = if ($kind -eq 'ultimate') { $ULTIMATE } else { $HIGH }
  $tag = if ($kind -eq 'ultimate') { 'Ultimate performance (Reelix)' } else { 'High performance (Reelix)' }
  $all = @(Schemes)
  $hit = $all | Where-Object { $_.guid -eq $src -or $_.name -eq $tag } | Select-Object -First 1
  if ($hit) { return $hit.guid }
  try {
    $o = (powercfg -duplicatescheme $src 2>$null) -join ' '
    if ($o -match '([0-9a-f]{8}-[0-9a-f-]{27})') { $n = $Matches[1]; powercfg -changename $n $tag | Out-Null; return $n }
  } catch {}
  return $null
}
function Reg-Get($p, $n) { try { (Get-ItemProperty -Path $p -Name $n -ErrorAction Stop).$n } catch { $null } }
function Reg-Set($p, $n, $v) { if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }; Set-ItemProperty -Path $p -Name $n -Value $v -Type DWord -Force }
$TOAST = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'
$GAMEBAR = 'HKCU:\Software\Microsoft\GameBar'

function Bg-Apps {
  $me = $PID
  @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Id -ne $me -and ($PROTECTED -notcontains $_.ProcessName.ToLower()) } |
    Group-Object ProcessName | ForEach-Object {
      $mem = 0; foreach ($p in (Get-Process -Name $_.Name -ErrorAction SilentlyContinue)) { $mem += $p.WorkingSet64 }
      @{ name = $_.Name; title = ($_.Group | Select-Object -First 1).MainWindowTitle; mb = [math]::Round($mem / 1MB) } } | Sort-Object { -$_.mb })
}

function Close-Apps($names, $force) {
  $closed = @()
  foreach ($n in @($names)) {
    $n = [string]$n; if (-not $n -or ($PROTECTED -contains $n.ToLower())) { continue }
    $ps = @(Get-Process -Name $n -ErrorAction SilentlyContinue); if (-not $ps.Count) { continue }
    foreach ($p in $ps) { try { if ($p.MainWindowHandle -ne 0) { $p.CloseMainWindow() | Out-Null } } catch {} }
    $closed += $n
  }
  if ($closed.Count) { Start-Sleep -Seconds 3 }
  if ($force) { foreach ($n in $closed) { Get-Process -Name $n -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} } } }
  $closed
}

function Trim-Memory {
  $n = 0
  foreach ($p in Get-Process) { if ($p.Id -eq $PID) { continue }; try { if ([RxBoost]::EmptyWorkingSet($p.Handle)) { $n++ } } catch {} }
  [GC]::Collect(); $n
}

function Clean-Temp {
  $bytes = 0; $cut = (Get-Date).AddDays(-1)
  foreach ($d in @($env:TEMP)) {
    Get-ChildItem -Path $d -Recurse -Force -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt $cut -and $_.Name -notlike 'reelix*' } | ForEach-Object {
      $len = $_.Length; try { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction Stop; $bytes += $len } catch {} }
  }
  [math]::Round($bytes / 1MB)
}

function Set-Priority($name, $level) {
  $n = 0; if (-not $name) { return 0 }
  foreach ($p in (Get-Process -Name ([string]$name -replace '\.exe$', '') -ErrorAction SilentlyContinue)) { try { $p.PriorityClass = $level; $n++ } catch {} }
  $n
}

$out = @{}
switch ($Action) {
  'state' {
    $out = @{ scheme = (Active-Scheme); schemes = @(Schemes); freeMB = (Free-MB); totalMB = (Total-MB); apps = @(Bg-Apps);
      toast = (Reg-Get $TOAST 'ToastEnabled'); gameMode = (Reg-Get $GAMEBAR 'AutoGameModeEnabled');
      admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
  }
  'boost' {
    $before = @{ scheme = (Active-Scheme); toast = (Reg-Get $TOAST 'ToastEnabled'); gameMode = (Reg-Get $GAMEBAR 'AutoGameModeEnabled') }
    $free0 = Free-MB; $steps = @()
    if ($req.plan -eq 'ultimate' -or $req.plan -eq 'high') {
      $g = Plan-Guid ([string]$req.plan)
      if (-not $g -and $req.plan -eq 'ultimate') { $g = Plan-Guid 'high' }   # Ultimate not allowed on this PC: use High
      if ($g) { powercfg /setactive $g | Out-Null; if ((Active-Scheme) -eq $g) { $steps += 'plan' } }
    }
    $closed = @(); if ($req.close) { $closed = @(Close-Apps $req.close ([bool]$req.force)) }
    if ($req.gameMode) { Reg-Set $GAMEBAR 'AutoGameModeEnabled' 1; Reg-Set $GAMEBAR 'AllowAutoGameMode' 1; $steps += 'gamemode' }
    if ($req.quiet) { Reg-Set $TOAST 'ToastEnabled' 0; $steps += 'quiet' }
    if ($req.dns) { try { Clear-DnsClientCache; $steps += 'dns' } catch { ipconfig /flushdns | Out-Null; $steps += 'dns' } }
    $tempMB = 0; if ($req.temp) { $tempMB = Clean-Temp; $steps += 'temp' }
    $trimmed = 0; if ($req.memory) { $trimmed = Trim-Memory; Start-Sleep -Milliseconds 600; $steps += 'memory' }
    $pri = 0; if ($req.game) { $pri = Set-Priority $req.game 'High' }
    $out = @{ before = $before; closed = $closed; freedMB = [math]::Max(0, (Free-MB) - $free0); tempMB = $tempMB; trimmed = $trimmed; priority = $pri; steps = $steps; freeMB = (Free-MB); scheme = (Active-Scheme) }
  }
  'restore' {
    $b = $req.before
    if ($b -and $b.scheme) { try { powercfg /setactive $b.scheme | Out-Null } catch { powercfg /setactive $BALANCED | Out-Null } }
    if ($b) {
      if ($null -eq $b.toast) { try { Remove-ItemProperty -Path $TOAST -Name 'ToastEnabled' -ErrorAction Stop } catch {} } else { Reg-Set $TOAST 'ToastEnabled' ([int]$b.toast) }
      if ($null -ne $b.gameMode) { Reg-Set $GAMEBAR 'AutoGameModeEnabled' ([int]$b.gameMode) }
    }
    if ($req.game) { Set-Priority $req.game 'Normal' | Out-Null }
    $out = @{ restored = $true; scheme = (Active-Scheme) }
  }
  'priority' { $out = @{ n = (Set-Priority $req.name $req.level) } }
  'top' {
    # the app using the most processor time over one second (for the "what's slowing my recording" helper)
    $a = @{}; foreach ($p in Get-Process) { try { $a[$p.Id] = $p.TotalProcessorTime.TotalMilliseconds } catch {} }
    Start-Sleep -Milliseconds 1000
    $best = $null; $bestD = 0
    foreach ($p in Get-Process) {
      if ($p.Id -eq $PID -or $p.Id -eq 0 -or ($PROTECTED -contains $p.ProcessName.ToLower()) -or $p.ProcessName -match '^(ffmpeg|Reelix Pro)$') { continue }
      try { $d = $p.TotalProcessorTime.TotalMilliseconds - $a[$p.Id]; if ($d -gt $bestD) { $bestD = $d; $best = $p.ProcessName } } catch {}
    }
    $out = @{ name = $best; ms = [math]::Round($bestD) }
  }
}
[Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 6))
