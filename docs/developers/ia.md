---
title: Trabajar con IA
summary: Cómo usar Claude, Cursor, Copilot u otro asistente para extender un módulo de Runly — AGENTS.md, llms.txt, qué pedirle y qué revisar antes de subir.
order: 7
---
Los módulos de Runly están pensados para que un asistente de IA pueda trabajar en ellos con poca explicación. Todo lo que necesita está en el ZIP y en esta documentación.

Si tu asistente soporta MCP remoto, también puede trabajar directamente con tus proyectos de Developer Hub —con tu identidad, permisos que eliges y aprobación humana para operaciones sensibles—: ver [Conectar asistentes de IA por MCP](mcp.md).

## Qué darle al asistente

| Recurso | Qué contiene | Cómo usarlo |
|---|---|---|
| `AGENTS.md` (en el ZIP) | Reglas del módulo: qué archivos puede tocar, cómo se registran pantallas, prohibiciones (SQL, UUID, diálogos nativos). | Déjalo en la raíz de la carpeta: Claude Code, Cursor, Codex y Copilot lo leen solos. |
| `GUIA_DESARROLLO_RUNLY.md` (en el ZIP) | Diccionario de datos de **tu** módulo: tablas, columnas, endpoints, permisos, relaciones y librerías con versión. | Menciónalo en tu petición: *"lee GUIA_DESARROLLO_RUNLY.md antes de empezar"*. |
| `docs/` (en el ZIP) | Esta misma documentación de desarrolladores en Markdown, tal como estaba al descargar el ZIP. | El asistente la lee sin internet; es la referencia principal si no puede abrir runly.mx. |
| [`/llms.txt`](https://runly.mx/llms.txt) | Índice de esta documentación y de la ayuda de cada módulo, en formato para IA. | Pega la URL si el asistente puede navegar. |
| [`/llms-full.txt`](https://runly.mx/llms-full.txt) | Toda la documentación para desarrolladores en un solo archivo de texto. | Adjúntalo o pega la URL cuando el asistente no tenga acceso al ZIP. |
| Cada página en Markdown | Agrega `.md` a la URL de cualquier página (`/documentacion/desarrolladores/pantallas-react.md`). | Para darle solo el tema que necesita. |

## Crear un módulo nuevo con IA

**Dentro de Runly (MirAI):** Constructor de módulos > **Nueva aplicación** > **Con IA**. Describe lo que necesitas registrar en lenguaje normal; MirAI arma las entidades, los campos (usando Contactos, Colaboradores, Inventario o Proyectos cuando corresponde) y un Kanban si hay un estado. Revisa el borrador, ajusta nombre y clave, y créalo: se abre en el editor visual. Requiere la IA configurada en la instancia.

**Con tu propio asistente sobre un módulo existente:** en el editor del Constructor, menú **…** > **Preparar para IA externa**. Runly te da un texto listo con la descripción actual del módulo, qué leer dentro del ZIP, las reglas que no se pueden romper y qué devolver; descarga el ZIP, pega el texto en tu asistente, describe el cambio donde dice `<<Describe aquí...>>` y sube el ZIP que te devuelva en **Módulos > Subir actualización**.

**Sin el Constructor:**

1. En **Módulos > Subir módulo**, abre **¿Vas a crear un módulo nuevo?**, escribe el nombre y da **Descargar paquete base** (ver *Flujo con ZIP*). Trae un módulo instalable de ejemplo, `AGENTS.md`, la guía, esta documentación y pantallas de referencia en `docs/ejemplos/` (Listado, Detalle, Formulario, Tablero) hechas con el kit de `@runly/ui`.
2. Descomprímelo, ábrelo con tu asistente y describe el módulo completo:

```
Este es el paquete base de un módulo de Runly (lee AGENTS.md, GUIA_DESARROLLO_RUNLY.md y docs/).
Conviértelo en "Préstamos de equipo":
- Entidad Préstamo: artículo (relación a inventory_item), persona (relación a hr_employee),
  fecha de salida, fecha de regreso, estado (Prestado, Devuelto, Vencido), notas.
- Un tablero con StatCard de préstamos activos y vencidos, basado en docs/ejemplos/.
- Una conexión related a inventory_item para ver los préstamos en la ficha del artículo
  (docs/conexiones.md), con onTargetDelete 'restrict'.
- Cambia Registro por Préstamo en modelos, vistas, API, permisos y navegación.
```

3. Sube el ZIP con **Subir módulo**: la revisión muestra errores de compilación, cambios de tablas y la **Revisión de diseño** (con *Copiar para la IA* para pegarle las observaciones). Corrige y vuelve a subir hasta que salga limpia, luego instálalo.

## Una buena petición

```
Estoy extendiendo el módulo de Runly custom.encuestas (carpeta actual).
Lee AGENTS.md, GUIA_DESARROLLO_RUNLY.md y docs/ antes de empezar.

Quiero una pantalla "Resultados" que muestre, por encuesta, una gráfica de
barras con el conteo de respuestas por opción.

- Hazla como vista CUSTOM con un componente React en components/.
- Usa @runly/ui (PageHeader, Card, SelectField, EmptyState, ErrorState) y recharts.
- Los datos salen de la API del módulo; si falta un endpoint, agrégalo en api/.
- Aumenta la versión del manifiesto.
```

Funciona mejor si dices **qué** quieres ver (no cómo programarlo), **de dónde salen los datos** y **qué componentes** prefieres.

## Qué revisar antes de subir

- [ ] `module.manifest.js`: la clave no cambió y la versión aumentó.
- [ ] Cada pantalla nueva tiene su componente registrado en `components/index.js`, su vista `views/<nombre>.custom.js` y su entrada en `views` (y en `navigation` si va en el menú).
- [ ] `schema.component` coincide con la clave de `registry.register`, y `schema.path` es la URL completa `/app/m/<clave>/...`.
- [ ] No hay `import React from 'react'`, `React.useState`, `window.confirm`, `<select>` ni colores fijos (`bg-white`).
- [ ] Los `fetch` usan `buildApiHeaders(token, companyId)` y `apiBaseUrl`.
- [ ] En `api/`, el SQL usa `prisma.$queryRaw` con plantillas, filtra por empresa y no genera UUID en JavaScript.
- [ ] En `models/` solo se agregan campos o tablas (nada se quita ni cambia de tipo).

Después súbelo con **Subir actualización**: la revisión de Runly detecta errores de compilación y cambios de tablas peligrosos antes de aplicar nada.

## Errores típicos de un asistente

| Síntoma | Causa | Corrección |
|---|---|---|
| *Cannot read properties of null (reading 'useState')* | `import React from 'react'` o `React.useState`. | Import nombrado: `import { useState } from 'react'`. |
| *Componente no registrado* | Clave distinta entre `registry.register` y `schema.component`. | Usa exactamente `<clave del módulo>:<Componente>`. |
| La subida se bloquea por cambios de tablas | El asistente quitó o renombró un campo en `models/`. | Deshaz ese cambio; agrega un campo nuevo en su lugar. |
| Error `company_required` | `fetch` sin encabezado de empresa. | `headers: buildApiHeaders(token, companyId)`. |
| La pantalla usa TypeScript | Los bundles de módulos solo aceptan `.js`/`.jsx`. | Pide que lo convierta a JavaScript. |
