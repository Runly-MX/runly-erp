# F01-D: proves that a file sealed by the runtime vault does not open under a different Windows account.
# Needs an ELEVATED PowerShell (it creates and removes a temporary local user). From the repo root:
#   cargo build --example dpapi_probe --manifest-path apps/local-runtime/src-tauri/Cargo.toml
#   powershell -ExecutionPolicy Bypass -File apps/local-runtime/scripts/dpapi-cross-account.ps1
# The temporary account and its files are removed at the end, even on failure.
$ErrorActionPreference = 'Stop'
$probe = Join-Path (Get-Location).Path 'apps/local-runtime/src-tauri/target/debug/examples/dpapi_probe.exe'
if (-not (Test-Path $probe)) { throw 'Build the probe first (see header).' }
$work = Join-Path ([System.IO.Path]::GetTempPath()) "runly-dpapi-xacct-$PID"
$user = "rlyx$PID"
$pw = ConvertTo-SecureString ([guid]::NewGuid().ToString('N') + 'Aa1!') -AsPlainText -Force
New-Item -ItemType Directory -Force $work | Out-Null
try {
  $sealed = Join-Path $work 'audit.key'
  & $probe seal $sealed audit.key
  New-LocalUser -Name $user -Password $pw -AccountNeverExpires | Out-Null
  icacls $work /grant "${user}:(OI)(CI)RX" | Out-Null
  icacls (Split-Path $probe) /grant "${user}:(OI)(CI)RX" | Out-Null
  $cred = New-Object System.Management.Automation.PSCredential($user, $pw)
  $same = & $probe open $sealed audit.key
  $otherOut = Join-Path $work 'other.txt'
  Start-Process -FilePath $probe -ArgumentList "open `"$sealed`" audit.key" -Credential $cred -WorkingDirectory $work -Wait -RedirectStandardOutput $otherOut -LoadUserProfile | Out-Null
  Write-Output "same account:  $same"
  Write-Output "other account: $(Get-Content $otherOut)"
} finally {
  Remove-LocalUser -Name $user -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
