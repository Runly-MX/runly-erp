# Restart Manager probe (rc.4 A-2 diagnosis): polls which processes Windows' Restart Manager reports as using a file,
# whether a process with the executable's name is listed, and whether the file opens for writing. One JSON line per
# sample. Read-only: never closes or kills anything.
#   powershell -NoProfile -File rm-probe.ps1 -Path <exe> -Ms 15000 -Every 100
param([Parameter(Mandatory)][string]$Path, [int]$Ms = 15000, [int]$Every = 100)
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class RmProbe {
  [StructLayout(LayoutKind.Sequential)] struct RM_UNIQUE_PROCESS { public int dwProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct RM_PROCESS_INFO { public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType; public uint AppStatus; public uint TSSessionId; [MarshalAs(UnmanagedType.Bool)] public bool bRestartable; }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, string key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint nf, string[] f, uint na, IntPtr a, uint ns, string[] s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint need, ref uint n, [In, Out] RM_PROCESS_INFO[] info, ref uint reasons);
  public static string Probe(string path) {
    uint h; if (RmStartSession(out h, 0, Guid.NewGuid().ToString()) != 0) return "ERR_SESSION";
    try {
      if (RmRegisterResources(h, 1, new[] { path }, 0, IntPtr.Zero, 0, null) != 0) return "ERR_REGISTER";
      uint need = 0, n = 0, reasons = 0; int r = RmGetList(h, out need, ref n, null, ref reasons);
      if (r == 0) return "";
      if (r != 234) return "ERR_LIST_" + r;
      var info = new RM_PROCESS_INFO[need]; n = need; r = RmGetList(h, out need, ref n, info, ref reasons);
      var o = new List<string>(); for (int i = 0; i < n; i++) o.Add(info[i].Process.dwProcessId + ":" + info[i].strAppName + ":" + info[i].ApplicationType);
      return string.Join(" ", o.ToArray());
    } finally { RmEndSession(h); }
  }
}
"@
$name = [IO.Path]::GetFileNameWithoutExtension($Path)
$sw = [Diagnostics.Stopwatch]::StartNew()
while ($sw.ElapsedMilliseconds -lt $Ms) {
  $rm = [RmProbe]::Probe($Path)
  $listed = @(Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { try { $_.Path -eq $Path } catch { $false } }).Count
  $writable = $true; try { $fs = [IO.File]::Open($Path, 'Open', 'ReadWrite', 'None'); $fs.Close() } catch { $writable = $false }
  Write-Output ('{{"t":{0},"rm":"{1}","listed":{2},"writable":{3}}}' -f $sw.ElapsedMilliseconds, $rm, $listed, $writable.ToString().ToLower())
  Start-Sleep -Milliseconds $Every
}
