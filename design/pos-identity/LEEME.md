# Runly POS: revisión de identidad visual

Tres propuestas visuales para la misma aplicación de punto de venta: **Air**, **Studio** y **Flow**. Ninguna está aprobada.

Todo es una demostración con datos ficticios. No cobra, no guarda nada y no está conectado al sistema real.

## Cómo abrirlo

1. Extrae el ZIP completo. No abras los archivos desde dentro del ZIP.
2. Abre `index.html` para ver la galería.
3. Abre `lab.html` para usar el prototipo. Cambia concepto, tema y tamaño de pantalla desde la barra superior.

No necesita internet, servidor ni instalación. Úsalo en Chrome o Edge: es el motor de la aplicación real, y en Firefox el vidrio de Flow puede verse sin desenfoque.

## Qué hay

| Carpeta o archivo | Contenido |
| --- | --- |
| `index.html` | Galería con comparación, recomendación y requisitos |
| `lab.html` | Laboratorio interactivo |
| `shots/` | @SHOTS@ capturas en resolución original |
| `comparativas/claro/` y `comparativas/oscuro/` | La misma pantalla en los tres conceptos, en una sola imagen |
| `comparativas/resumen-*.jpg` | Cuatro láminas con las pantallas principales: laptop y teléfono, claro y oscuro. Buen punto de partida |
| `tokens/` | Colores, radios, tipografía y movimiento de cada concepto, en claro y oscuro |
| `recursos/` | Marca e ilustraciones de productos en SVG |
| `fonts/` | Tipografías incluidas, con su licencia |
| `codigo/` | Código fuente de los componentes y estilos |
| `REQUISITOS.md` | Lo que el producto final debe hacer de verdad |

## Cómo leer los nombres

Las capturas se llaman `concepto-pantalla.jpg`. Si terminan en `-dark`, son del tema oscuro.

| En el nombre | Equipo | Tamaño |
| --- | --- | --- |
| sin prefijo | Laptop | 1366 x 768 |
| `-desk` y `kit` | Escritorio | 1920 x 1080 |
| `term-` | Terminal táctil | 1024 x 768 |
| `tabh-` | Tableta horizontal | 1280 x 800 |
| `tabv-` | Tableta vertical | 820 x 1180 |
| `phone-` | Teléfono Android | 390 x 844, capturado a 780 x 1688 |

Pantallas: `login` entrada con PIN, `setup` configuración, `sale` venta, `list` venta con lector, `cart` ticket en teléfono, `customer` cliente, `weight` producto por peso, `charge-*` cobro, `done` venta cobrada, `analytics` analítica, `devices` equipos, `products` productos, `menu` todas las áreas, `kit` componentes, `offline` sin internet, `empty`, `loading` y `noresults`.

En `comparativas/`, el orden siempre es Air, Studio y Flow: de arriba abajo en pantallas horizontales y de izquierda a derecha en las verticales.

## Contexto para quien revise

**Producto:** punto de venta comercial para Windows, Android y web, que funciona sin internet. Lo mantiene un solo desarrollador.

**Se quiere evitar:** naranja dominante, exceso de morado, degradados innecesarios, pestañas horizontales, formularios amontonados y aspecto de panel administrativo.

**Dirección preliminar, sin aprobar:** combinar la claridad de Air, la productividad de Studio y la sofisticación visual de Flow.

**Requisitos que no son decorativos:** varias formas de pago, pagos mixtos, fotografías locales de productos y selección de clientes. `REQUISITOS.md` explica qué existe hoy y qué falta.

**Preguntas útiles para la revisión**

1. ¿Qué concepto se entiende más rápido en la pantalla de venta?
2. ¿Qué elementos concretos conviene tomar de cada uno para la combinación?
3. ¿Dónde puede estorbar el vidrio de Flow al trabajo de caja?
4. ¿Qué concepto aguanta mejor el teléfono y el tema oscuro?
5. ¿Qué cambiaría para que no se parezca a otros productos?

## Límites

- Los productos son ilustraciones, no fotografías.
- No se ha probado en equipos físicos, con lector de pantalla ni con cajeros reales.
- El costo gráfico del vidrio de Flow en equipos modestos no está medido.
