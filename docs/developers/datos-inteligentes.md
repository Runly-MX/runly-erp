---
title: Datos inteligentes
summary: Campos calculados (fórmulas), resúmenes de registros relacionados, valores únicos y reglas de validación de los módulos de Runly, y el lenguaje de expresiones que comparten.
order: 5.5
---
Un módulo puede calcular y proteger sus propios datos sin código. El servidor es la autoridad: calcula, valida y rechaza al guardar; el navegador solo muestra y previsualiza.

Requiere el toolchain del ERP con `features.formulas` (`RME3_CAPABILITIES.engine.features` y `GET /module-builder/capabilities`). El toolchain fijado del Developer Hub puede ir por detrás: hasta que se republique, `runly_validate` rechaza estos tipos (`INVALID_FIELD_TYPE`).

## Campo calculado (`formula`)

```json
{ "key": "subtotal", "label": "Subtotal", "type": "formula", "resultType": "number",
  "expression": "cantidad * precio * (1 - descuento / 100)", "displayFormat": "currency" }
```

- `resultType`: `number`, `text`, `boolean` o `date`. Columna: `NUMERIC(18,4)`, `VARCHAR(255)`, `BOOLEAN`, `DATE`.
- `displayFormat` (solo `number`): `currency` o `number`. Solo cambia cómo se muestra.
- `expression` es el texto que escribe una persona. Al compilar se deriva `formula: { version: 1, tree }`, la forma declarativa que guarda y evalúa el motor. Si ambos existen, manda el texto.
- El valor se **guarda** en la columna: ordena, filtra, busca y se usa en reportes y dashboards como cualquier número.
- Los clientes no pueden escribirlo: la API lo ignora en `POST` y `PATCH`. No es requerido ni admite `default`.
- Se calcula en el servidor al **crear** y al **editar** (con el registro completo, bloqueado, en la misma transacción). Cuando una publicación agrega o cambia una fórmula, Runly recalcula los registros existentes.
- Una fórmula puede leer otras fórmulas y resúmenes del mismo registro. Las dependencias se resuelven en orden estable; una referencia circular, un campo inexistente o un tipo incompatible impiden publicar.
- Cambiar el nombre de un campo en el Constructor reescribe las fórmulas que lo usan. Eliminar un campo que una fórmula usa deja el módulo inválido hasta ajustarla.
- Pueden leerse campos `text`, `textarea`, `email`, `phone`, `select`, `markdown`, `richtext`, `color`, `number`, `decimal`, `boolean`, `date`, `datetime` (como fecha), `formula` y `rollup`. No `relation`, `file`, `json` ni `multiselect`.

## Lenguaje de expresiones

Referencias: la clave del campo (`cantidad`). Textos con comillas (`"abierto"`), números (`1.16`), `true`, `false`, `null`.

Operadores, de menor a mayor precedencia: `OR` `||` · `AND` `&&` · `==` `=` `!=` `<>` · `<` `<=` `>` `>=` · `+` `-` `&` (unir texto) · `*` `/` `%` · `-x` `!x` `NOT x`. Los paréntesis agrupan.

| Grupo | Funciones |
|---|---|
| Lógica | `IF(c, a, b)`, `AND`, `OR`, `NOT`, `COALESCE(a, b, ...)`, `EMPTY(x)` |
| Números | `ROUND(x, n)`, `FLOOR`, `CEIL`, `ABS`, `MIN`, `MAX` |
| Texto | `CONCAT(a, b, ...)`, `UPPER`, `LOWER`, `TRIM`, `CONTAINS(t, b)`, `LEN`, `TEXT(x)`, `NUMBER(t)` |
| Fechas | `DAYS_BETWEEN(inicio, fin)`, `ADD_DAYS(fecha, n)`, `YEAR`, `MONTH`, `DAY` |

Semántica, igual en el servidor y en la vista previa del Constructor:

- Determinista: no hay `NOW()` ni `TODAY()` (el valor guardado no caducaría solo) ni azar.
- Un `null` en una operación aritmética da `null`. Dividir o módulo entre cero da `null`.
- Aritmética decimal exacta (punto fijo de 8 decimales, no punto flotante): `+` y `-` son exactos; `*` y `/` redondean a 8 decimales, mitad lejos de cero; `ROUND(x, n)` redondea a `n` (0 a 8) con la misma regla; `%` conserva el signo del dividendo. Dividir o módulo entre cero, o un resultado fuera de ±99 999 999 999, da `null` (desbordamiento). Al guardar se redondea a 4 decimales (`NUMERIC(18,4)`), mitad lejos de cero. Los decimales guardados se leen como texto exacto, nunca como `double`. Usa `decimal` para importes y `number` solo para enteros.
- Comparar valores de distinto tipo es falso; `null == null` es verdadero. `AND`, `OR` y `NOT` solo consideran verdadero un booleano verdadero.
- Límites: 1 000 caracteres, 200 nodos, 32 niveles, 1 000 pasos de evaluación, textos de 500 caracteres. Sin `eval`, sin funciones propias y sin acceso a nada más que los campos del registro.
- Los errores son estructurados: `EXPR_SYNTAX`, `EXPR_UNKNOWN_FUNCTION`, `EXPR_UNKNOWN_FIELD`, `EXPR_ARITY`, `EXPR_TYPE`, `EXPR_LIMIT`, `EXPR_CYCLE`, `EXPR_RESULT_TYPE`, `EXPR_RESULT_MISMATCH`, con la posición en el texto cuando se conoce.

## Resumen de relacionados (`rollup`)

```json
{ "key": "horas_reales", "label": "Horas reales", "type": "rollup",
  "rollup": { "entity": "tarea", "field": "proyecto", "aggregate": "sum", "source": "horas" } }
```

- `entity`: la entidad cuyos registros se resumen; `field`: su campo `relation` hacia esta entidad; `aggregate`: `count`, `sum`, `avg`, `min` o `max`; `source`: campo numérico (`number`, `decimal` o `formula` numérica que no dependa de otro resumen). `count` no usa `source`.
- Cuenta solo registros activos de la **misma empresa**. `sum` y `count` de un grupo vacío dan `0`; `avg`, `min` y `max` dan `null`.
- Se guarda en la columna y se **refresca en la misma transacción** de cada alta, edición, desactivación o cambio de padre del registro relacionado. El registro padre se bloquea antes de recalcular, así que escrituras simultáneas no pierden cuentas. Las fórmulas del padre que leen el resumen se recalculan con él.
- Seguridad: quien no tenga el permiso `<módulo>.<entidad relacionada>.read` recibe `null` en el resumen y no puede ordenar por él.
- Un resumen no puede leer valores derivados de otro resumen (`EXPR_CYCLE`).

## Valores únicos (`uniques`)

```json
"uniques": [
  { "name": "serie", "fields": ["serie"], "message": "Ese número de serie ya está registrado." },
  { "name": "codigo_sucursal", "fields": ["sucursal", "codigo"] }
]
```

- Uno a cuatro campos; la combinación no puede repetirse **dentro de la empresa** (otra empresa puede usar el mismo valor).
- Es un índice único de PostgreSQL (`<tabla>_uq_<name>`), no una consulta previa: dos escrituras simultáneas no pueden duplicar. La API responde `409` con `message`.
- Los valores vacíos no cuentan como repetidos. Con eliminación suave, un registro desactivado libera su valor (`activeOnly`, por omisión; `false` lo mantiene reservado); reactivarlo en conflicto responde `409`.
- Si ya existen duplicados al agregar la restricción, la actualización queda bloqueada (`NEEDS_CHECK`): el informe de actualización lista los grupos en conflicto (`conflicts`: valores, cuántos y los primeros ids). Runly **no** modifica ni elimina registros; corrige los datos y vuelve a publicar.
- No se pueden usar `formula`, `rollup`, `file`, `json`, `multiselect` ni textos largos.

## Reglas de validación (`checks`)

```json
"checks": [
  { "key": "fechas", "expression": "EMPTY(fin) OR fin > inicio", "message": "La fecha final debe ser posterior a la inicial." },
  { "key": "cantidad", "expression": "cantidad >= 0", "message": "La cantidad no puede ser negativa." }
]
```

- La expresión debe dar booleano. Se evalúa con el registro resultante, **después** de calcular las fórmulas. Si no es verdadera, la API responde `422` con `message` y no guarda.
- Un campo vacío compara como falso: para campos opcionales incluye el caso (`EMPTY(x) OR x >= 0`).
- Máximo 20 reglas por entidad.

## Dónde se aplica

Todas las escrituras de la API generada del módulo (crear, editar, desactivar y reactivar). No hay otra ruta de escritura: importaciones y automatizaciones del módulo usan esa misma API. Los datos de un respaldo se restauran tal cual y se vuelven a validar al editarlos.
