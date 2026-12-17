# B3-19/S8: Windows Firewall isolation of WebView2 for ONE dedicated Windows account. Needs an elevated PowerShell (Run as administrator).
# It never changes the default policy and never touches other accounts: every rule is an outbound BLOCK for msedgewebview2.exe
# scoped to the SID of the POS account (-LocalUser) and grouped as "RunlyPOS-B319", so one command reverts it.
#   .\b319-firewall.ps1 -Action Install -User RunlyPOS
#   .\b319-firewall.ps1 -Action Status  -User RunlyPOS     (also lists WebView2 versions that have NO rule yet)
#   .\b319-firewall.ps1 -Action Revert
# The runtime (runly_local_runtime.exe), not WebView2, talks to central and to Edge, so those connections are not blocked.
# Re-run Install after a WebView2 runtime update: rules are per executable path (a new version folder has no rule until then).
param([Parameter(Mandatory)][ValidateSet('Install', 'Status', 'Revert')][string]$Action, [string]$User)
$ErrorActionPreference = 'Stop'
$group = 'RunlyPOS-B319'
function Test-Admin { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrator') }
function Get-WebView2Exes {
  $roots = @("${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application", "$env:ProgramFiles\Microsoft\EdgeWebView\Application")
  foreach ($r in $roots) { if (Test-Path $r) { Get-ChildItem $r -Directory | Where-Object { $_.Name -match '^\d+\.' } | ForEach-Object { Join-Path $_.FullName 'msedgewebview2.exe' } | Where-Object { Test-Path $_ } } }
}
if ($Action -ne 'Status' -and -not (Test-Admin)) { throw 'Run this in an elevated PowerShell (administrator): it creates or removes firewall rules.' }
switch ($Action) {
  'Install' {
    if (-not $User) { throw '-User <dedicated Windows account> is required' }
    $sid = (New-Object Security.Principal.NTAccount($User)).Translate([Security.Principal.SecurityIdentifier]).Value
    if ($sid -eq [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { throw 'Use a DEDICATED account for the register, not the account you are running this from' }
    $sddl = "D:(A;;CC;;;$sid)"
    foreach ($exe in Get-WebView2Exes) {
      $name = "RunlyPOS-B319 block WebView2 ($exe)"
      if (-not (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName $name -Group $group -Direction Outbound -Action Block -Program $exe -LocalUser $sddl -Profile Any | Out-Null
      }
      "rule ok: $exe"
    }
    'Installed. Verify as the POS account (see docs/RUNLY_POS_B319_ISOLATION.md).'
  }
  'Status' {
    $rules = Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue
    "rules in group ${group}: $(@($rules).Count)"
    $covered = @($rules | ForEach-Object { ($_ | Get-NetFirewallApplicationFilter).Program })
    foreach ($exe in Get-WebView2Exes) { if ($covered -contains $exe) { "covered:   $exe" } else { "NOT COVERED: $exe" } }
  }
  'Revert' {
    Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    "Removed every rule of group $group. Nothing else was changed."
  }
}
