---
title: Páginas compuestas
summary: "Pantallas de módulo diseñadas visualmente o generadas por IA como datos (vista COMPOSED): layout responsivo, componentes empresariales, datos vinculados, acciones, parámetros de ruta, seguridad y compatibilidad con el resto del Constructor."
order: 2.5
---
Una **página compuesta** es una vista `COMPOSED` del módulo: un árbol serializable de componentes (sin JavaScript, sin CSS libre y sin SQL) que el Constructor edita visualmente y que Runly Developer puede generar con las mismas estructuras. El ERP la dibuja con el mismo renderer en el módulo instalado, en la vista previa y en el diseñador, así que lo que se diseña es lo que se publica.

Requiere `engine.features.pages` = 1 (`RME3_CAPABILITIES.engine.features`). Una definición con páginas declara `requires.engineFeatures.pages`; un ERP anterior la rechaza con `MODULE_REQUIRES_NEWER_RUNTIME`. Las vistas anteriores (TABLE, FORM, DETAIL, PAGE, DASHBOARD, KANBAN, CARDS, CALENDAR, TIMELINE, REPORT, CUSTOM) no cambian ni hay que migrarlas: una página compuesta convive con ellas y las usa por debajo (el formulario de una entidad, sus acciones, sus permisos).

## Forma de una página

```json
{
  "key": "activos.resumen", "kind": "COMPOSED",
  "schema": {
    "title": "Resumen de activos", "path": "/app/m/custom.activos/resumen",
    "permissionKey": "activos.activo.read", "layout": { "maxWidth": "xl", "gap": "md" },
    "params": [{ "name": "activoId", "type": "uuid" }],
    "root": [ { "id": "titulo", "type": "heading", "props": { "text": "Resumen", "level": 1 } } ]
  }
}
```

- `path` debe quedar dentro de `/app/m/<moduleKey>/`. Un segmento `:nombre` declara un **parámetro** (`text`, `uuid` o `number`); una página con parámetros no entra al menú. Una página no puede sustituir rutas del sistema ni de otras vistas.
- `root` es una lista de **nodos**: `{ id, type, props?, source?, actions?, visible?, children? }`. El `id` es estable (`[a-z][A-Za-z0-9_]*`, único en la página). Máximo 120 nodos, 8 niveles y 24 componentes de datos.
- Se agrega al módulo en `views[]`. Agrégala a `navigation[]` con `page: "<key de la vista>"` para mostrarla en el menú.

## Componentes

El catálogo legible por máquina es `describePageComponents()` (`@runly/module-engine`) y viaja en el registro del toolchain. Cualquier otra propiedad, componente o clave se rechaza.

| Tipo | Categoría | Qué hace |
|---|---|---|
| `container`, `section`, `card` | estructura | Agrupan; `maxWidth`, `gap`, `title`. |
| `row` + `column` | estructura | Fila de 12 columnas; `column.props.span` y `order` aceptan un número o `{ base, md, lg }`. `row.props.stack` (`md` por defecto, `lg`, `never`) decide cuándo se apila. |
| `grid` | estructura | `columns` por dispositivo (1 a 6). |
| `tabs` + `tab`, `accordion` + `accordionItem` | estructura | Pestañas y paneles. |
| `heading`, `text`, `separator` | contenido | Texto estático. |
| `stat` | datos | Indicador: conteo, suma, promedio, mínimo o máximo de una entidad. |
| `chart` | datos | Barras, línea, pastel o dona agrupando por un campo. |
| `recordList` | datos | Lista corta de registros recientes. |
| `recordTable` | datos | Tabla paginada en el servidor (máx. 100 por página), columnas, orden, filtros, apertura de otra página, acciones por fila, masivas y de barra. |
| `recordDetail` | datos | Campos de un registro tomado de un parámetro; acciones del registro. |
| `form` | datos | El formulario estándar de la entidad (alta o edición), con sus validaciones y su diseño; no existe un segundo motor de formularios. |
| `actionButton` | acción | Navegar, abrir el alta de una entidad o ejecutar una acción de barra. |

Los 12 tipos de datos y acciones reutilizan lo que ya existe: `stat`, `chart` y `recordList` usan el contrato de fuentes de los dashboards; `recordTable` y `recordDetail` usan la misma consulta autorizada con columnas y paginación; `form` monta el formulario de la entidad; las acciones son las de `entities[].actions`.

## Datos

`source` es `{ entity, filters?, orderBy?, aggregate?, aggregateField?, groupBy?, limit? | pageSize? }`. Un filtro compara un campo con un valor literal o con un **parámetro de la página**: `{ "field": "activo", "operator": "eq", "value": { "param": "activoId" } }`. No hay SQL, ni nombres de tabla, ni `company_id`.

Una sola petición (`POST /modules/:key/pages/query`) trae todos los componentes de datos de la página, así que no hay N+1 ni peticiones repetidas. Tras una acción exitosa se actualizan solo las consultas de la página, sin recargar la aplicación.

## Seguridad

- El servidor autoriza cada consulta: empresa activa, permiso `<módulo>.<entidad>.read` de cada entidad usada y `permissionKey` de la página. Ocultar un componente (`visible`) no protege sus datos.
- Los valores derivados (rollups y fórmulas que los leen) siguen la regla conservadora de siempre: quien no puede leer la entidad de origen no los ve ni los deduce con filtros, orden, agrupación, totales o gráficos; el componente falla sin revelar valores.
- Los parámetros se tipan en el servidor; un valor inválido no llega a SQL y el componente muestra un error.
- Las acciones se ejecutan por la ruta normal del módulo: permisos, condiciones, límite de 100 registros, idempotencia y bitácora. En el diseñador no se ejecuta nada.

## Responsivo y visibilidad

Sin posicionamiento absoluto. `span`, `order` y `columns` aceptan `{ base, md, lg }` (móvil, tablet, escritorio; el valor que falta toma el de un dispositivo menor). `visible: { devices: ["tablet", "desktop"], when: "params.estado == 'activo'" }` muestra el nodo solo en esos dispositivos y cuando la expresión (el mismo lenguaje de expresiones, con `params.<nombre>`) es verdadera.

## Diseñador

Constructor > **Páginas** (se carga bajo demanda): paleta, árbol, lienzo con modos Escritorio / Tablet / Móvil, inspector generado desde el catálogo, deshacer y rehacer, y la lista de problemas de la definición. La vista previa usa datos sintéticos y nunca modifica datos. Publicar valida estructura, referencias (entidades, campos, acciones, páginas destino, parámetros) y compatibilidad del toolchain; una página con errores no se publica.

Códigos de diagnóstico: `INVALID_PAGE`, `UNKNOWN_PAGE_COMPONENT`, `UNSAFE_PAGE_CONTROL`, `UNKNOWN_ENTITY`, `UNKNOWN_FIELD`, `UNKNOWN_ACTION`, `ACTION_PLACEMENT_MISMATCH`, `AGGREGATE_TYPE_MISMATCH`, `PAGE_LINK_NOT_FOUND`, `PAGE_PARAM_UNKNOWN`, `PAGE_PARAM_MISSING`, `UNKNOWN_PERMISSION`.

## Ida y vuelta con IA

La definición es la misma que genera el diseñador: un módulo creado con Runly Developer (MCP) se abre y se edita visualmente en el Constructor, y al revés. Un formulario no puede ocultar restricciones del modelo: un campo obligatorio sigue exigiéndose en el servidor aunque el diseño no lo muestre, y los campos calculados nunca se escriben.
