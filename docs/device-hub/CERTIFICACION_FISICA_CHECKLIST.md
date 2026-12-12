# Certificación física del Device Hub: banco de referencia y lista de comprobación

Para: quien ejecute la certificación física con hardware autorizado por el dueño. Estado: **no ejecutada**. F04-E no compró, instaló ni usó hardware; todo lo de abajo es preparación.

## 1. Reglas

- Solo hardware que el dueño autorice por escrito para la prueba; nunca el equipo personal (monitores, impresoras, OneNote) por defecto.
- Sin instalar controladores ni cambiar la impresora predeterminada desde Runly. Si un modelo necesita controlador, lo instala el responsable del banco y se anota versión y origen oficial.
- Cada resultado se registra por **modelo y firmware**: un modelo certificado no certifica a su familia.
- "Referencia" = modelo propuesto para el banco. "Certificado" = pasó todas las filas de su sección con evidencia. Nada está certificado hoy.

## 2. Banco de referencia propuesto (fuentes oficiales consultadas 2026-12-12)

| Puesto | Modelo de referencia | Por qué | Fuente oficial | Pendiente de confirmar |
|---|---|---|---|---|
| Térmica 80 mm USB + Ethernet + cajón | Epson TM-m30III (modelo estándar) | USB y Ethernet 10/100, puerto de cajón, papel 58-80 mm, 203 dpi | epson.eu ficha TM-m30III; manual Epson (download4.epson.biz, cap. 7) | Conjunto de comandos ESC/POS y pines de cajón en el manual técnico del modelo |
| Térmica 58 mm portátil Bluetooth Classic | Epson TM-P20II (modelo Bluetooth) | 58 mm, 203 dpi, Bluetooth | epson.com.au ficha TM-P20II | Que el modelo exponga SPP (puerto COM) en Windows y no solo BLE; soporte ESC/POS confirmado solo para su predecesor |
| Cajón de dinero | Cajón RJ11 compatible con la impresora del puesto 1 (12 V o 24 V según su manual) | Pulso desde la impresora | Manual de la impresora | Tensión y pin; no se afirma compatibilidad eléctrica |
| Lector USB HID | Un lector 1D/2D de mano en modo teclado USB con sufijo Enter configurable | Ruta keyboard wedge | Guía del fabricante elegido | Modelo a elegir con su guía de configuración oficial |
| Lector Bluetooth HID | Un lector de mano Bluetooth en modo HID | Misma ruta por Bluetooth | Guía del fabricante elegido | Modelo a elegir; medir pausas reales entre caracteres |
| Terminal Android industrial | Zebra TC22 (o TC21) con DataWedge | Adaptador por intent ya escrito con extras de DataWedge | techdocs.zebra.com DataWedge Intent Output (14.x) | Versión de DataWedge del sistema; no existe Runly POS Android (solo prueba del adaptador) |
| Báscula MT-SICS | Báscula o terminal Mettler Toledo con MT-SICS por RS-232 (p. ej. terminal IND400 o balanza de laboratorio con MT-SICS) | Protocolo implementado | mt.com Reference Manual MT-SICS (balanzas estándar/avanzadas; IND400 SICS Commands) | Respuestas `S +`/`S -`, parámetros de serie del modelo; una báscula de comercio con otro protocolo no sirve |
| Impresora de etiquetas ZPL | Zebra ZD421 (203 dpi) | ZPL/ZPL II, USB; Ethernet como opción | zebra.com ficha técnica ZD421 y guía de usuario ZD421/ZD621 | Ethernet es opcional (pedirla con módulo) |
| Impresora de etiquetas TSPL | TSC TE210 | TSPL-EZ, 203 dpi, USB/Ethernet según SKU | tscprinters.com (serie TE) | Ficha oficial del SKU exacto; velocidad y ancho varían por fuente |
| Segundo monitor | Monitor externo dedicado del banco (no los del dueño) | Pantalla del cliente | - | DPI distinto al principal y conexión en caliente |

## 3. Instalación reproducible del banco

1. Windows 10/11 limpio o perfil de prueba, sin OneNote como impresora predeterminada; anotar versión de Windows y de WebView2.
2. Instalar Runly POS (binario release del commit a certificar) y aprovisionar contra una instancia de prueba.
3. Conectar un dispositivo a la vez; anotar puerto COM, nombre de impresora en Windows, dirección IP privada, firmware.
4. Configurar desde el Device Hub (guía `CONFIGURACION_PERIFERICOS.md`) y exportar el diagnóstico antes y después de cada sección.

## 4. Lista de comprobación por dispositivo

Cada fila: resultado (PASA / FALLA / NO EJECUTADO), fecha, evidencia (foto, archivo del diagnóstico, nombre del ticket), quien la ejecutó.

### Impresoras de tickets
- [ ] Ticket de prueba: ancho, acentos (ñ, á), importes alineados, QR legible por un teléfono, corte.
- [ ] Venta real en efectivo: un ticket, sin duplicados; reimpresión marcada como copia.
- [ ] Sin papel: el trabajo termina FAILED o UNKNOWN y nunca se reenvía solo.
- [ ] Desconexión a mitad de trabajo (cable de red o Bluetooth): UNKNOWN, resolución con supervisor, reenvío único.
- [ ] Impresora apagada al iniciar: "No detectado ahora" (Windows) o fallo de conexión (LAN) sin bloquear la venta.

### Cajón
- [ ] Una venta en efectivo abre el cajón una vez; la reimpresión no lo abre.
- [ ] Apertura manual pide supervisor.
- [ ] Pulso configurado no calienta el solenoide (medir con el manual del cajón).

### Lectores
- [ ] 50 lecturas consecutivas sin códigos truncados ni unidos (USB y Bluetooth por separado); anotar pausa máxima medida en el asistente.
- [ ] Lectura durante el cobro o el PIN: rechazada, no escribe en el campo.
- [ ] Android: el intent de DataWedge llega al adaptador con el remitente verificado (API 34+).

### Báscula
- [ ] Lectura estable, inestable, cero, negativo, sobrecarga: estados correctos.
- [ ] Tara aceptada y tara rechazada.
- [ ] Desconexión: TIMEOUT o DISCONNECTED dentro de la espera, la venta sigue.
- [ ] Una lectura nunca entra a la venta (venta por peso bloqueada).

### Pantalla del cliente
- [ ] Monitor secundario físico: aparece solo en el monitor elegido; bienvenida, carrito, confirmación con cambio.
- [ ] Desconectar el monitor: la ventana se cierra, no aparece en la pantalla del operador.
- [ ] Ningún dato interno (SKU, costo, operador) visible.

### Etiquetas
- [ ] Seis plantillas impresas a la resolución real; códigos de barras y QR leídos por un lector del banco.
- [ ] Texto con caracteres especiales impreso tal cual (sin comandos).
- [ ] Confirmar la etiqueta de prueba deja "Confirmado por una persona"; cambiar el perfil lo borra.

### Conjunto
- [ ] Lab integrado repetido con dispositivos reales (20 pasos de la sección 5 del informe F04-E).
- [ ] Estabilidad de varios días con la caja encendida.

## 5. Aprobación

Un modelo queda "Certificado" solo si todas las filas de su sección pasan, con evidencia adjunta y firma del responsable. Cualquier FALLA deja el modelo como "Probado con hardware, no certificado" y abre una incidencia.
