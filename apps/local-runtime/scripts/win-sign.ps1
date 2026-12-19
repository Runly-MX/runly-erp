# Authenticode signing hook for build-pos.mjs (Tauri bundle.windows.signCommand; called once per binary: the executable,
# the uninstaller and the installer). The certificate is chosen by thumbprint from the current user's store
# (Cert:\CurrentUser\My): a code-signing certificate imported there, or an EV token whose provider exposes it there.
# No certificate, key or password is read from the repository.
#   RUNLY_WIN_SIGN_THUMBPRINT  required: thumbprint of the code-signing certificate.
#   RUNLY_WIN_SIGN_TIMESTAMP   optional: RFC 3161 timestamp URL from the certificate authority (use it for real releases).
#   RUNLY_WIN_SIGN_UNTRUSTED=1 lab only: accept a disposable self-signed certificate whose root is not trusted.
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'
$thumb = $env:RUNLY_WIN_SIGN_THUMBPRINT
if (-not $thumb) { Write-Error 'RUNLY_WIN_SIGN_THUMBPRINT is not set'; exit 2 }
$cert = Get-ChildItem -Path Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Thumbprint -eq $thumb } | Select-Object -First 1
if (-not $cert) { Write-Error "no code-signing certificate with thumbprint $thumb in Cert:\CurrentUser\My"; exit 2 }
$sign = @{ FilePath = $File; Certificate = $cert; HashAlgorithm = 'SHA256' }
if ($env:RUNLY_WIN_SIGN_TIMESTAMP) { $sign.TimestampServer = $env:RUNLY_WIN_SIGN_TIMESTAMP }
$null = Set-AuthenticodeSignature @sign
$check = Get-AuthenticodeSignature -FilePath $File
$ok = $check.Status -eq 'Valid' -or ($env:RUNLY_WIN_SIGN_UNTRUSTED -eq '1' -and $check.Status -eq 'UnknownError')
if (-not $ok -or $check.SignerCertificate.Thumbprint -ne $thumb) { Write-Error "signature check failed for ${File}: $($check.Status)"; exit 1 }
Write-Output "signed $([IO.Path]::GetFileName($File)) ($($check.Status))"
