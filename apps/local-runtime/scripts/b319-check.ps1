# B3-19 in about a minute, from the owner's own session (double click on "Prueba de bloqueo.cmd"): asks for administrator permission
# and, once, for the password of the dedicated account; Windows receives it, nothing is stored. As that account it makes the register's
# WebView2 try to reach the internet on purpose (b319-provoke.mjs), without and with the firewall rule (b319-firewall.ps1); with the rule
# still on, links a register, sells and sends against a disposable backend (b319-works.mjs, needs Docker). It removes the rule and says the result in plain Spanish. Nothing else on the machine changes. Acceptance: docs/RUNLY_POS_B319_ISOLATION.md.
param([string]$User = 'RunlyPOS', [string]$Exe, [string]$Stage, [string]$Out, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$fw = "$PSScriptRoot\b319-firewall.ps1"
if (-not $Out) { $Out = "$env:PUBLIC\Documents\RunlyPOS-B319\$(Get-Date -Format yyyyMMdd-HHmmss)" } # one folder per run: nothing is deleted
function Say($t, $c = 'White') { Write-Host $t -ForegroundColor $c }

if ($Stage) { # as the dedicated account: only the attempt
  # Start-Process -Credential can hand over the caller's folders: these must be the dedicated account's own.
  $home2 = [Environment]::GetFolderPath('UserProfile'); $env:USERPROFILE = $home2; $env:LOCALAPPDATA = "$home2\AppData\Local"; $env:APPDATA = "$home2\AppData\Roaming"
  $env:TEMP = "$home2\AppData\Local\Temp"; $env:TMP = $env:TEMP; New-Item -ItemType Directory -Force $env:TEMP | Out-Null
  Set-Content "$Out\$Stage-cuenta.txt" ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
  $ErrorActionPreference = 'Continue' # a warning on stderr is not a failure: the result file decides
  if ($Stage -eq 'trabajo') { & (Get-Content "$Out\node.txt") "$PSScriptRoot\b319-works.mjs" client $Exe $Out *> "$Out\$Stage-salida.txt" }
  else { & (Get-Content "$Out\node.txt") "$PSScriptRoot\b319-provoke.mjs" $Exe "$Out\$Stage.json" *> "$Out\$Stage-salida.txt" }
  exit $LASTEXITCODE
}

if (-not $Exe) {
  $Exe = Get-ChildItem "$repo\apps\local-runtime\dist\lab-*\runly_local_runtime.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $Exe -or -not (Test-Path $Exe)) { throw 'No encuentro la version de laboratorio de Runly POS (apps\local-runtime\dist\lab-*).' }
$node = (Get-Command node -ErrorAction Stop).Source
if (-not (Get-LocalUser $User -ErrorAction SilentlyContinue)) { throw "Falta la cuenta de Windows $User." }
if ($CheckOnly) { "ok: $Exe | $node | $User"; exit 0 }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Say 'Windows te va a pedir permiso: responde Si.'
  Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-User', $User, '-Exe', "`"$Exe`""
  exit 0
}

Say 'PRUEBA DE BLOQUEO DE RUNLY POS' Cyan
Say 'Dura entre uno y dos minutos. Runly POS se abrira y se cerrara solo tres veces: no escribas nada ahi.'
$cred = Get-Credential -UserName "$env:COMPUTERNAME\$User" -Message "Contrasena de la cuenta $User de esta computadora"
if (-not $cred) { throw 'Prueba cancelada: no se escribio la contrasena.' }
New-Item -ItemType Directory -Force $Out | Out-Null
icacls $Out /grant "${User}:(OI)(CI)M" | Out-Null
Set-Content "$Out\node.txt" $node

function Try-Leave($stage) {
  $a = '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-User', $User, '-Exe', "`"$Exe`"", '-Stage', $stage, '-Out', "`"$Out`""
  try { $p = Start-Process powershell -Credential $cred -LoadUserProfile -WindowStyle Hidden -WorkingDirectory $env:PUBLIC -ArgumentList $a -PassThru }
  catch { throw "Windows no dejo entrar con la cuenta $User. Revisa la contrasena y vuelve a intentarlo. ($($_.Exception.Message))" }
  if (-not $p.WaitForExit(120000)) { taskkill /F /T /PID $p.Id | Out-Null; throw "La prueba tardo demasiado y se detuvo. Detalle: $Out\$stage-salida.txt" }
  if (-not (Test-Path "$Out\$stage.json")) { throw "La prueba no termino. Detalle: $Out\$stage-salida.txt" }
  Get-Content "$Out\$stage.json" -Raw | ConvertFrom-Json
}
$server = $null; $work = $null; $workWhy = $null
try {
  $server = Start-Process $node -ArgumentList "`"$PSScriptRoot\b319-works.mjs`"", 'server', "`"$Out`"" -WorkingDirectory $repo -WindowStyle Hidden -PassThru -RedirectStandardOutput "$Out\servidor-salida.txt" -RedirectStandardError "$Out\servidor-errores.txt"
  & $fw -Action Revert | Out-Null # a rule left by an interrupted run would spoil the first half
  Say "`n1 de 3: la caja intenta salir a internet SIN bloqueo..." Yellow
  $free = Try-Leave 'sin-bloqueo'
  Say "   Salidas logradas: $($free.reached) de 2"
  Say "`n2 de 3: lo intenta otra vez CON bloqueo..." Yellow
  & $fw -Action Install -User $User | Out-Null
  $shut = Try-Leave 'con-bloqueo'
  Say "   Salidas logradas: $($shut.reached) de 2"
  Say "`n3 de 3: con el bloqueo puesto, conecta una caja de prueba, vende y envia..." Yellow
  try {
    for ($i = 0; $i -lt 60 -and -not (Test-Path "$Out\servidor.json") -and -not $server.HasExited; $i++) { Start-Sleep 1 }
    Start-Sleep -Milliseconds 500
    if (-not (Test-Path "$Out\servidor.json")) { throw "El servidor de prueba no abrio. Detalle: $Out\servidor-errores.txt" }
    $cfg = Get-Content "$Out\servidor.json" -Raw | ConvertFrom-Json; if ($cfg.error) { throw $cfg.error }
    $work = Try-Leave 'trabajo'
    Set-Content "$Out\parar" ''; [void]$server.WaitForExit(30000)
    $central = (Get-Content "$Out\central.json" -Raw | ConvertFrom-Json).sales
    if (-not $work.ok) { $workWhy = $work.error } elseif ($work.webviewOut) { $workWhy = 'la regla no estaba activa' } elseif ($central -ne 2) { $workWhy = "llegaron $central ventas de 2" }
    Say $(if ($workWhy) { "   No funciono: $workWhy" } else { '   Conecto, vendio con y sin red, y llegaron las 2 ventas.' })
  } catch { $work = $null; $workWhy = $_.Exception.Message; Say "   No se pudo probar: $workWhy" }
} finally { & $fw -Action Revert | Out-Null; Set-Content "$Out\parar" ''; if ($server -and -not $server.WaitForExit(20000)) { taskkill /F /T /PID $server.Id | Out-Null }; Say "`nRegla de bloqueo retirada: tu computadora queda como estaba." }

$result = if ($free.app -ne 'OK' -or $shut.app -ne 'OK' -or $free.reached -ne 2) { 'SIN CONCLUSION' } elseif ($shut.reached -gt 0 -or ($work -and $workWhy)) { 'NO PASO' } elseif (-not $work) { 'PASO A MEDIAS' } else { 'PASO' }
[pscustomobject]@{ result = $result; exe = $Exe; withoutRule = $free; withRule = $shut; work = $work; workProblem = $workWhy; at = (Get-Date).ToString('o') } | ConvertTo-Json -Depth 5 | Set-Content "$Out\resultado.json" -Encoding utf8
Say "`nRESULTADO: $result" $(if ($result -eq 'PASO') { 'Green' } else { 'Yellow' })
switch ($result) {
  'PASO' { Say 'Con la regla, la caja ya no sale a donde no debe y sigue vendiendo y enviando.' }
  'PASO A MEDIAS' { Say "El bloqueo funciona, pero falto comprobar que la caja venda con el puesto: $workWhy" }
  'SIN CONCLUSION' { Say 'La caja no pudo salir ni siquiera sin la regla (revisa que haya internet), o no llego a abrir. Hay que repetirla.' }
  'NO PASO' { Say 'Algo no funciono con la regla puesta. Avisa para revisarlo.' }
}
Say "Puedes cerrar esta ventana. El detalle quedo en $Out"
