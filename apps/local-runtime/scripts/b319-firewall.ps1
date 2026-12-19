# B3-19/S8: Windows Firewall isolation of WebView2 for ONE dedicated Windows account. Install and Revert need an elevated
# PowerShell (Run as administrator); Status only reads. It never changes the default policy and never touches other accounts:
# every rule is an outbound BLOCK for one msedgewebview2.exe, scoped to the SID of the POS account (-LocalUser) and grouped as
# "RunlyPOS-B319", so one command reverts all of it.
#   .\b319-firewall.ps1 -Action Install -User RunlyPOS
#   .\b319-firewall.ps1 -Action Status  -User RunlyPOS   (rules, their account, WebView2 versions WITHOUT a rule, running WebView2)
#   .\b319-firewall.ps1 -Action Revert
# The runtime (runly_local_runtime.exe), not WebView2, talks to central and to Edge, so those connections are not blocked.
# Rules are per executable path: re-run Install after every WebView2 runtime update (Status shows "NOT COVERED" until then).
# Procedure and acceptance: docs/RUNLY_POS_B319_ISOLATION.md.
param([Parameter(Mandatory)][ValidateSet('Install', 'Status', 'Revert')][string]$Action, [string]$User)
$ErrorActionPreference = 'Stop'
$group = 'RunlyPOS-B319'
# The enum, not a string: IsInRole('Administrator') looks up a group with that literal name and is always false.
function Test-Admin { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
function Get-WebView2Exes {
  $roots = @("${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application", "$env:ProgramFiles\Microsoft\EdgeWebView\Application")
  foreach ($r in $roots) { if (Test-Path $r) { Get-ChildItem $r -Directory | Where-Object { $_.Name -match '^\d+\.' } | ForEach-Object { Join-Path $_.FullName 'msedgewebview2.exe' } | Where-Object { Test-Path $_ } } }
}
function Get-Sid([string]$name) { (New-Object Security.Principal.NTAccount($name)).Translate([Security.Principal.SecurityIdentifier]).Value }
function Get-RuleRows {
  foreach ($r in @(Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue)) {
    $sddl = ($r | Get-NetFirewallSecurityFilter).LocalUser
    $sid = if ($sddl -match ';;;(S-[0-9-]+)\)') { $Matches[1] } else { '' }
    $acct = try { (New-Object Security.Principal.SecurityIdentifier($sid)).Translate([Security.Principal.NTAccount]).Value } catch { '?' }
    [pscustomobject]@{ Program = ($r | Get-NetFirewallApplicationFilter).Program; Action = $r.Action; Direction = $r.Direction; Enabled = $r.Enabled; Sid = $sid; Account = $acct }
  }
}
if ($Action -ne 'Status' -and -not (Test-Admin)) { throw 'Run this in an elevated PowerShell (administrator): it creates or removes firewall rules.' }
switch ($Action) {
  'Install' {
    if (-not $User) { throw '-User <dedicated Windows account> is required' }
    $sid = Get-Sid $User
    if ($sid -eq [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { throw 'Use a DEDICATED account for the register, not the account you are running this from' }
    $exes = @(Get-WebView2Exes)
    if (-not $exes.Count) { throw 'No machine-wide WebView2 runtime found under Program Files: nothing to protect. Install the register first (it installs WebView2).' }
    $sddl = "D:(A;;CC;;;$sid)"
    foreach ($exe in $exes) {
      $name = "RunlyPOS-B319 block WebView2 ($exe)"
      if (-not (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName $name -Group $group -Direction Outbound -Action Block -Program $exe -LocalUser $sddl -Profile Any | Out-Null
      }
    }
    $rows = @(Get-RuleRows | Where-Object { $exes -contains $_.Program })
    $bad = @($rows | Where-Object { $_.Sid -ne $sid -or $_.Action -ne 'Block' -or $_.Direction -ne 'Outbound' -or $_.Enabled -ne 'True' })
    $rows | Format-Table Program, Action, Direction, Enabled, Account -AutoSize | Out-String
    if ($rows.Count -ne $exes.Count -or $bad.Count) { throw "Verification failed: $($rows.Count) rules for $($exes.Count) WebView2 executables, $($bad.Count) not an enabled outbound block for $User" }
    "Installed and read back: $($rows.Count) outbound block rule(s) for $User ($sid). Next: verification as $User (docs/RUNLY_POS_B319_ISOLATION.md)."
  }
  'Status' {
    $rows = @(Get-RuleRows)
    "rules in group ${group}: $($rows.Count)"
    $rows | Format-Table Program, Action, Direction, Enabled, Account -AutoSize | Out-String
    if ($User) { $sid = Get-Sid $User; $other = @($rows | Where-Object { $_.Sid -ne $sid }); if ($other.Count) { "WARNING: $($other.Count) rule(s) scoped to another account" } }
    $covered = @($rows | ForEach-Object { $_.Program })
    foreach ($exe in Get-WebView2Exes) { if ($covered -contains $exe) { "covered:     $exe" } else { "NOT COVERED: $exe" } }
    foreach ($p in @(Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -ExpandProperty Path -Unique)) { if ($covered -contains $p) { "running, covered:     $p" } else { "running, NOT COVERED: $p" } }
  }
  'Revert' {
    $rules = @(Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue)
    $rules | Remove-NetFirewallRule
    $left = @(Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue).Count
    "Removed $($rules.Count) rule(s) of group $group; left: $left. Nothing else was changed."
  }
}
