// F04-E: window helpers for labs. They only ever touch top-level windows of a process THIS lab spawned (matched by pid):
// never another application's window, never keystrokes. Closing posts WM_CLOSE, the same message the title bar's X sends,
// so the POS runs its real close path (CloseRequested -> the customer display is destroyed with it).
import { execFileSync } from 'node:child_process'

const PS = (pid, closeTitle) => `
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class RunlyLabWin { public delegate bool P(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(P p, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }
"@
$target = ${Number(pid)}; $out = New-Object System.Collections.ArrayList
[RunlyLabWin]::EnumWindows({ param($h, $l) $p = 0; [void][RunlyLabWin]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq $target -and [RunlyLabWin]::IsWindowVisible($h)) { $sb = New-Object Text.StringBuilder 256; [void][RunlyLabWin]::GetWindowText($h, $sb, 256); [void]$out.Add(@{ h = [int64]$h; title = $sb.ToString() }) }; $true }, [IntPtr]::Zero) | Out-Null
${closeTitle ? `$main = $out | Where-Object { $_.title -ne 'Pantalla del cliente' -and $_.title -ne '' } | Select-Object -First 1
if ($main) { [void][RunlyLabWin]::PostMessage([IntPtr]$main.h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }` : ''}
ConvertTo-Json -Compress @($out)`

/** Visible top-level windows of `pid`: [{ h, title }] (WebView2 may add an untitled helper window). */
export function windowsOf(pid) {
  try { return JSON.parse(execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS(pid, false)], { encoding: 'utf8', timeout: 20000 }).trim() || '[]') } catch { return [] }
}

/** Minimizes the visible windows of `pid`, as the title bar does. */
export function minimize(pid) {
  const ps = `Add-Type 'using System; using System.Runtime.InteropServices; public class RunlyLabMin { [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int c); }'; foreach ($h in @(${windowsOf(pid).map((w) => Number(w.h)).join(',')})) { [void][RunlyLabMin]::ShowWindowAsync([IntPtr]$h, 6) }`
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20000 })
}

/** Posts WM_CLOSE to the POS main window of `pid` (the window that is not the customer display). Returns the windows seen. */
export function closeMainWindow(pid) {
  try { return JSON.parse(execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS(pid, true)], { encoding: 'utf8', timeout: 20000 }).trim() || '[]') } catch { return [] }
}

/** True when `pid` is no longer running. */
export function exited(pid) {
  try { return !execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).includes(`"${pid}"`) } catch { return false }
}
