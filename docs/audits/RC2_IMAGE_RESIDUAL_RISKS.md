# Riesgos residuales de las imagenes RC2

Candidato `df26ec44f4f0651cc557b73765ee2ff5765d0489`. Imagenes construidas localmente desde un clon limpio (`*-rc2-df26ec44f`) y escaneadas con Docker Scout 1.24.0 (linux/amd64, solo severidad CRITICAL y HIGH). Cero CRITICAL.

| Imagen | Image ID local | HIGH |
| --- | --- | --- |
| api | `sha256:285773e8fe2ddb10d25925e134cb0d4bcc347570d2ff6bd4ad4701dc09a600e3` | 2 |
| web | `sha256:d27ce65e1b9276d90a991cd63562ce44fab021bbbdeb0015642dae3a147e0729` | 2 |
| content-worker | `sha256:f3472bd7595949e9c028c8137e97e77b333d0819e10b03a90b033f22b1b210c4` | 6 |

Los digests de registro existen solo despues de publicar; los IDs anteriores no sustituyen al digest.

## Hallazgos

| Aviso | Imagen | Paquete | Correccion | Estado |
| --- | --- | --- | --- | --- |
| CVE-2026-107891 | api, web | musl 1.2.6-r3 (Alpine 3.24) | 1.2.6-r6 | Pendiente de Alpine estable; ya registrado en la revision de seguridad de Content Intelligence |
| CVE-2026-140044 | api, web | busybox 1.37.0-r32 (Alpine 3.24) | 1.38.0-r9 | Igual |
| CVE-2026-117610, -118370, -141595, -141596, -137992 | content-worker | expat compilado por Runly (2.11.0 git 20261202) | segun el escaner | Ya registrados en `OCR_SECURITY_ADVISORIES.md` y `OCR_NEURAL_FINAL.md` |
| CVE-2026-148636 | content-worker | perl-base 5.40.1-6+deb13u1 (Debian trixie) | **not fixed** | Nuevo; analisis siguiente |

## Perl en Content Worker (CVE-2026-148636)

- Es `perl-base`, paquete `Essential: yes` y `Priority: required` de Debian. `dpkg` depende de el para operar; no se puede desinstalar sin romper la imagen base.
- La aplicacion no usa Perl: no hay referencias en `apps/content-worker` ni en su Dockerfile. Los scripts Perl presentes son herramientas de mantenimiento de paquetes (debconf, adduser, update-rc.d).
- Alcanzabilidad: exige ejecutar `/usr/bin/perl` dentro del contenedor. El proceso corre como `uid=10001` sin privilegios; el servicio se despliega con sistema de archivos de solo lectura, `cap_drop: ALL`, `no-new-privileges`, `pids_limit: 64`, red interna sin Internet y sin acceso a base de datos ni Storage (`infra/docker/content.compose.yml`). Un atacante primero necesitaria ejecucion de codigo arbitrario en el worker; un archivo hostil por si solo no invoca Perl.
- Binarios con SUID presentes (su, passwd, mount...): neutralizados por `no-new-privileges` y usuario sin privilegios.
- Mitigacion posible sin afectar OCR, **no aplicada** (se pidio no reconstruir): en la etapa final del Dockerfile, tras instalar paquetes, retirar `/usr/bin/perl*` y las herramientas de apt/dpkg que no se usan en tiempo de ejecucion. Scout seguiria reportando el paquete porque lee la base de dpkg. Recomendado solo con una prueba de humo de OCR (imagenes y PDF) posterior.
- Dictamen: riesgo bajo y aceptado para el piloto; revisar cuando Debian publique la correccion.

## Otros riesgos

- Alpine musl/busybox en API y Web: sin explotacion conocida desde el codigo de la aplicacion; actualizar la base Alpine cuando publique las versiones corregidas.
- Scout deja archivos temporales que no puede borrar en `AppData\Local\Temp\docker-scout\sha256\`; permanecen sin tocar por la politica local.
- El Dockerfile de Content Worker ejecuta `apt-get upgrade`: reconstruir cambia el conjunto de paquetes. Para publicar exactamente lo escaneado, usar el digest que resulte de la publicacion y fijarlo en las instancias.
