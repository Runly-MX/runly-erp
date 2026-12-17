# Runly POS: revision real de producto y experiencia (2026-12-17)

Sin rediseno ni cambios de motor: esto solo muestra y evalua lo que existe. Capturas reales (ningun mockup ni imagen generada),
datos ficticios, instancias desechables. Galeria autonoma: `.e2e/shots/ux-review/index.html` (63 capturas; carpeta `img/` al lado).
Regenerar: `node .e2e/ux-review-gallery.mjs` (solo reune lo ya capturado).

## 1. Que interfaz es cual
| Modalidad | Interfaz real | Tecnologia | Componentes |
| --- | --- | --- | --- |
| Interfaces solo de laboratorio | Bloques `<!-- lab:start -->` de `apps/local-runtime/ui/index.html` (franja "laboratorio", "Productos de prueba", "Supervisor", "Historial local", "Resultado" con JSON, "Entorno de desarrollo") | HTML a mano | **No se envian**: `build-pos.mjs product` los elimina y el escaneo de textos de laboratorio lo verifica. Las ventanas rudimentarias con JSON y formularios amontonados que viste en los laboratorios son esto |
| POS conectado al ERP | `apps/desktop/src/modules/runly.pos` (Caja, Ordenes, Clientes, Cotizaciones y apartados, Analitica, Administracion, Restaurante) | React + `@runly/ui`, glass/tema Runly | Sistema de diseno Runly |
| Shell independiente web | `PosDeviceScreen` + `PosScreenShell`, dominio propio, modo kiosco | React + `@runly/ui` | **Los mismos componentes que el POS del ERP** |
| Aplicacion Windows comercial | `apps/local-runtime/ui/*.js` + `index.html` (26 archivos, ~2900 lineas JS) | **HTML/JS a mano, sin `@runly/ui`, sin la identidad Runly** (estilos `system-ui`, cajas grises) | Propios |
| POS autonomo offline | La misma UI de la aplicacion Windows | idem | idem |
| Caja conectada a Edge | La misma UI Windows + panel "Espacio Edge" | idem | idem |
| Administracion Edge | `apps/edge-dist/ui/setup.html` (asistente) y el centro de administracion servido por el Edge | HTML a mano | Propios. **No capturado** (requiere el instalador de Edge; ver pendientes) |
| Aplicacion Android | **La misma UI Windows** dentro del WebView, mas el boton "Camara" | idem | idem |

Conclusion corta: **hay dos productos visuales distintos.** El POS del ERP/shell web es un producto con identidad; la aplicacion Windows
(y por tanto Android y el POS autonomo) tiene una interfaz tecnica de referencia que **si forma parte de lo que se instala**.

## 2. Que se capturo (y con que)
Windows: ejecutable de laboratorio (release-lab) **con la UI de producto servida encima** (`ui-dist`, sin bloques de laboratorio), porque el
ejecutable de producto exige HTTPS publico y rechaza la CA de laboratorio; es el mismo `ui/` que empaqueta el instalador. Resoluciones 1366x768, 1920x1080,
820x1180, 390 px; claro y oscuro (la UI sigue el tema del sistema). Android: emulador x86_64 desechable (`adb screencap`, camara virtual del emulador).
Web: navegador con instancia desechable (`pos-direct-sale`, `pos-independent-shell`, `pos-commerce-pro`, `pos-analytics`, `commerce-restaurant`, `pos-device-link`).
**No capturado:** administracion del Edge (centro de administracion), editor del Ticket Designer en el ERP, tarjeta/transferencia (el catalogo ficticio solo tiene efectivo),
promociones aplicadas en el carrito y selector de cliente dentro de la aplicacion Windows (no existen ahi), imagenes de producto (el catalogo ficticio no las trae; las tarjetas
del ERP muestran iniciales), restaurante en la aplicacion Windows (no existe: solo en el ERP/web). Pruebas fallidas observadas durante la captura (no investigadas): `pos-retail-ui` (el script
busca un control que ya cambio), `commerce-restaurant-ui` 6 de 143, `pos-device-link-ui` 1 de 5, `ticket-designer-lab` T6.

## 3. Diagnostico UX (comerciante y cajero)
**Aplicacion Windows / Android (la interfaz que se instala):**
- *Herramienta interna, no producto comercial.* Una sola pagina larga apilando cajas grises: barra de 8 "pills" tecnicas (Dispositivo: 7fbaae, Empresa: 10dc59, Operador: 3479c6: identificadores, no nombres),
  Sincronizacion con la instancia (con un campo de URL para pegar), Espacio Edge (6 botones de consulta), barra Caja (11 botones del mismo peso) y solo despues la venta.
- *Jerarquia inexistente.* En 1366x768 la venta empieza a ~500 px; el cobro queda bajo el pliegue. Todos los botones son del mismo tamano y peso salvo el primario negro. "Cobrar" y "Preparar cobro" parecen secundarios.
- *Sin catalogo visual.* Buscar es un campo de texto; no hay cuadricula de productos, categorias, imagenes ni favoritos: el cajero debe conocer SKU o nombre. En el POS del ERP existe cuadricula con total y "Cobrar $137.00".
- *Ruido de operacion tecnica al cajero.* Panel de sincronizacion y "Espacio Edge" visibles en la pantalla de venta, y tambien en el asistente antes de vincular. Textos como "Por consolidar: 1 · esperando: 0 · en conciliacion: 0 · rechazadas: 0", "Terminal bloqueada", "Catalogo: pendiente de descarga".
- *Atajos de teclado:* buenos y visibles (F2/F4/F8/F9/Esc, F6/F7/F10/F11/F12): es lo mejor de la interfaz para un cajero con teclado.
- *Tactil/telefono:* sin diseno responsive propio; en telefono es la misma pila de cajas (pagina de ~2500 px), objetivos tactiles de 40 px, y en Android **la barra superior se encima con la barra de estado del sistema** (la hora y los iconos tapan "Runly"): falta el margen de area segura.
- *Formularios y dialogos:* no hay dialogos; los formularios se abren en linea dentro de la barra Caja (arqueo, movimiento, filtros de ventas) como campos sueltos pegados ("Tipo: E = entrada de efectivo" con un campo de texto). Fechas con `mm/dd/yyyy` nativo.
- *Errores:* mensajes claros y en espanol, pero sin jerarquia (franja de texto pequeno); estados vacios como una linea de texto ("Sin ventas en el periodo").
- *Tipografia/espaciado:* `system-ui`, tamanos 12-14 px en etiquetas, 28-34 px para totales (bien); el resto denso.
- *Accesibilidad:* hay `aria-label` y `role=status` en varias zonas; contraste adecuado en claro y oscuro; foco visible; **no hay navegacion por secciones ni encabezados reales** (`h2` de 14 px).
- *Coherencia con Runly:* nula. Sin logotipo, color de marca, tipografia ni componentes; no hay glass/liquid. **El POS autonomo no es coherente con el POS conectado a central.**

**POS del ERP y shell independiente (React):** jerarquia clara (cuadricula de productos, cliente, carrito, total grande, "Cobrar" en color de marca), navegacion comercial por pestanas, responsive real
(telefono con barra de total inferior), tema claro/oscuro, dialogos con `@runly/ui`, identidad Runly. Puntos a mejorar: tablas de Cotizaciones/Apartados y Analitica con poco peso visual en los estados vacios; el
shell independiente tiene 12+ pestanas en una sola barra que se desborda en laptop (Categorias queda cortada); las tarjetas de producto sin imagen muestran iniciales; la identidad del shell es un icono Store provisional.

## 4. Direccion (sin ejecutar todavia)
La brecha que importa no es pulir pantallas sino que **la aplicacion Windows/Android/offline no usa el sistema de diseno Runly**. Opciones a decidir juntos antes de cualquier trabajo:
1. Rehacer `apps/local-runtime/ui` con los mismos patrones del POS del ERP (cuadricula, carrito, cobro, barra de estado discreta, dialogos), manteniendo el motor y los contratos (`window.runly*`) intactos. Recomendada.
2. Cargar el POS React del ERP en el runtime (descartado por ahora: exige empaquetar React offline y cambia la superficie de seguridad del runtime).
Orden sugerido si se aprueba: venta y cobro primero (donde esta el valor y el riesgo), luego caja/corte, despues asistente y diagnostico; la franja Sincronizacion/Edge pasa a un indicador de estado con detalle bajo demanda.

## 5. Abrir el producto tu mismo (datos ficticios, instancias desechables; no tocan 4010/5173)
PowerShell, desde la raiz del repositorio (Docker debe estar activo):
- POS del ERP / shell web: `node .e2e/pos-demo.mjs` e imprime URL, usuario `admin@lupita.test` y clave `Fixture-Only-123`; Ctrl+C elimina todo. Prueba en el navegador a 1440, 1024, 768 y 390 px y con el tema oscuro.
- Aplicacion Windows (ventana visible): `node apps/local-runtime/scripts/build-pos.mjs lab` (si no esta construido) y `node .e2e/pos-runtime-demo.mjs`; cajero PIN `735204`, supervisor PIN `482913`; Ctrl+C elimina todo.
- Android: crear un AVD desechable, `node apps/local-runtime/scripts/build-android.mjs --target x86_64` y `node apps/local-runtime/scripts/android-lab.mjs` con `LAB_SHOTS=<carpeta>`.
- Galeria: abrir `.e2e/shots/ux-review/index.html` en el navegador.
