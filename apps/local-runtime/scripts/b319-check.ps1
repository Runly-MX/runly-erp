# B3-19 in one go, from the owner's own session (double click on "Prueba de bloqueo.cmd"): asks for administrator permission and,
# once, for the password of the dedicated account; Windows receives it, nothing is stored. It runs the containment proof AS that
# account twice, without and with the firewall rule (b319-firewall.ps1), removes the rule and says the result in plain Spanish.
# Nothing else on the machine changes. Procedure and acceptance: docs/RUNLY_POS_B319_ISOLATION.md.
#   -Seconds 1200 is the certifiable length (the leak shows after ~13 minutes); shorter values only try the procedure.
param([string]$User = 'RunlyPOS', [int]$Seconds = 1200, [string]$Exe, [string]$Stage, [string]$Out, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$fw = "$PSScriptRoot\b319-firewall.ps1"
if (-not $Out) { $Out = "$env:PUBLIC\Documents\RunlyPOS-B319\$(Get-Date -Format yyyyMMdd-HHmmss)" } # one folder per run: nothing is deleted
function Say($t, $c = 'White') { Write-Host $t -ForegroundColor $c }

if ($Stage) { # as the dedicated account: only the measurement
  Set-Location "$out\$Stage"
  $env:PROOF_SKIP_BASELINE = '1'; $env:PROOF_RUNS = '1'
  # Start-Process -Credential can hand over the caller's folders: these must be the dedicated account's own.
  $home2 = [Environment]::GetFolderPath('UserProfile'); $env:USERPROFILE = $home2; $env:LOCALAPPDATA = "$home2\AppData\Local"; $env:APPDATA = "$home2\AppData\Roaming"
  $env:TEMP = "$home2\AppData\Local\Temp"; $env:TMP = $env:TEMP; New-Item -ItemType Directory -Force $env:TEMP | Out-Null
  $node = Get-Content "$out\node.txt"
  & $node "$PSScriptRoot\webview2-containment-proof.mjs" $Exe $Exe $Seconds *> "$out\$Stage\salida.txt"
  exit $LASTEXITCODE
}

if (-not $Exe) {
  $Exe = Get-ChildItem "$repo\apps\local-runtime\dist\lab-*\runly_local_runtime.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $Exe -or -not (Test-Path $Exe)) { throw 'No encuentro la version de laboratorio de Runly POS (apps\local-runtime\dist\lab-*).' }
$node = (Get-Command node -ErrorAction Stop).Source
if (-not (Get-LocalUser $User -ErrorAction SilentlyContinue)) { throw "Falta la cuenta de Windows $User." }
$mins = [math]::Ceiling($Seconds * 2 / 60) + 3
if ($CheckOnly) { "ok: $Exe | $node | $User | $mins min"; exit 0 }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Say 'Windows te va a pedir permiso: responde Si.'
  Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-User', $User, '-Seconds', $Seconds, '-Exe', "`"$Exe`""
  exit 0
}

Say 'PRUEBA DE BLOQUEO DE RUNLY POS' Cyan
Say "Dura unos $mins minutos. Puedes seguir usando la computadora; no cierres esta ventana ni la de Runly POS LAB que se abrira."
$cred = Get-Credential -UserName "$env:COMPUTERNAME\$User" -Message "Contrasena de la cuenta $User de esta computadora"
if (-not $cred) { throw 'Prueba cancelada: no se escribio la contrasena.' }
New-Item -ItemType Directory -Force $out, "$out\sin-bloqueo", "$out\con-bloqueo" | Out-Null
icacls $out /grant "${User}:(OI)(CI)M" | Out-Null
Set-Content "$out\node.txt" $node

function Measure-Run($stage) {
  $a = '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-User', $User, '-Seconds', $Seconds, '-Exe', "`"$Exe`"", '-Stage', $stage, '-Out', "`"$out`""
  try { $p = Start-Process powershell -Credential $cred -LoadUserProfile -WindowStyle Hidden -WorkingDirectory $env:PUBLIC -ArgumentList $a -PassThru }
  catch { throw "Windows no dejo entrar con la cuenta $User. Revisa la contrasena y vuelve a intentarlo. ($($_.Exception.Message))" }
  $p.WaitForExit()
  $f = Get-ChildItem "$out\$stage\.artifacts" -Recurse -Filter 'webview2-containment.json' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $f) { throw "La medicion no termino. Detalle: $out\$stage\salida.txt" }
  (Get-Content $f.FullName -Raw | ConvertFrom-Json).results.contained1
}
try {
  Say "`n1 de 2: midiendo SIN bloqueo..." Yellow
  $free = Measure-Run 'sin-bloqueo'
  Say "   Conexiones externas vistas: $(@($free.external).Count)"
  Say "`n2 de 2: midiendo CON bloqueo..." Yellow
  & $fw -Action Install -User $User | Out-Null
  $shut = Measure-Run 'con-bloqueo'
  Say "   Conexiones externas vistas: $(@($shut.external).Count)"
} finally { & $fw -Action Revert | Out-Null; Say "`nRegla de bloqueo retirada: tu computadora queda como estaba." }

$canary = @($shut.canary | Where-Object { $_.reached }).Count; $leak = @($free.external).Count; $held = @($shut.external).Count
$result = if ($held -gt 0 -or $canary -gt 0 -or $shut.canary -isnot [array]) { 'NO PASO' } elseif ($leak -eq 0) { 'SIN CONCLUSION' } elseif ($Seconds -lt 1200) { 'SOLO ENSAYO' } else { 'PASO' }
[pscustomobject]@{ result = $result; seconds = $Seconds; exe = $Exe; withoutRule = $free.external; withRule = $shut.external; at = (Get-Date).ToString('o') } | ConvertTo-Json -Depth 5 | Set-Content "$out\resultado.json" -Encoding utf8
Say "`nRESULTADO: $result" $(if ($result -eq 'PASO') { 'Green' } else { 'Yellow' })
switch ($result) {
  'PASO' { Say 'Sin la regla la caja intento salir a internet por su cuenta; con la regla ya no pudo.' }
  'SIN CONCLUSION' { Say 'Esta vez no hubo ningun intento que bloquear, asi que no demuestra nada. Hay que repetirla.' }
  'NO PASO' { Say 'Algo salio a internet aun con la regla. Avisa para revisarlo.' }
  'SOLO ENSAYO' { Say 'El procedimiento funciona, pero duro menos de lo necesario para darlo por bueno.' }
}
Say "Puedes cerrar esta ventana. El detalle quedo en $out"
