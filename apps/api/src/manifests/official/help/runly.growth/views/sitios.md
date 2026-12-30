---
viewKey: /sites
title: Sitios conectados
summary: Que sitios web están enviando datos a Growth.
---
Consulta qué sitios (por ejemplo tu Sitio web de Runly, u otro sitio externo) están conectados y enviando visitas/leads a este módulo.

- Un sitio externo (que no vive en el módulo de Sitio web de Runly) también se puede conectar aquí para reportar sus visitas y formularios.
- Cada sitio conectado tiene su propio identificador; úsalo al integrar el sitio para que sus datos lleguen al lugar correcto.
- Si un sitio deja de enviar datos, revisa primero aquí que siga configurado como conectado.
- Al conectar un sitio con dominio, Runly crea sus **monitores** de disponibilidad y certificado SSL; los ves y los administras en **Monitores**.
- En **Ver código** puedes marcar **Avisar de errores reales de los visitantes** (opcional) para que las fallas del servidor que vean tus visitantes aparezcan en Monitores. Después de marcarlo, copia de nuevo el código y pégalo en tu sitio.

### Conectar un sitio externo y verificar

- El código de **Ver código** es una sola etiqueta `<script>` sin código en línea: pégala dentro del `<head>` de tu sitio. Si tu sitio tiene una política de seguridad (CSP), permite el servidor de Runly en `script-src` y `connect-src`.
- Después de publicarlo, abre tu sitio y pulsa **Verificar conexión**. Si aún no hay visitas, Runly te dice por qué:
  - **El script no ha cargado**: la etiqueta no está publicada o la CSP la bloquea.
  - **El origen no coincide**: el sitio carga desde una dirección distinta al dominio configurado (por ejemplo con o sin `www`). Corrige el dominio en **Editar**.
  - **No rastrear o consentimiento**: el script cargo, pero el navegador o el visitante impide enviar datos.
- El sitio de Runly con tu CSP estricta (como un portal de autenticación) puede no ser buen candidato para el script: usa un monitor de disponibilidad en **Monitores**.
