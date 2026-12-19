# Runly POS: procedimiento de certificacion fisica (para el propietario)

Estado: **no ejecutada**. Nada de lo siguiente esta certificado; este documento solo dice que necesitas, que conectar y que
pulsar. Se apoya en `docs/device-hub/CERTIFICACION_FISICA_CHECKLIST.md` (filas por dispositivo) y en el Device Hub de la
propia caja: Dispositivos > cada pestana, y Dispositivos > Diagnostico (exporta el estado sin secretos antes y despues).

## Reglas

1. Se certifica un **modelo y firmware**, nunca una marca. Epson, Star y CLine tienen una fila cada uno **por modelo**;
   un modelo que pasa no certifica su familia. Escribe el modelo exacto, firmware y controlador (version y origen) en el acta.
2. Una prueba = una fila con PASA / FALLA / NO EJECUTADO, fecha, evidencia (foto o diagnostico exportado) y quien la hizo.
3. No instales controladores desde Runly ni cambies la impresora predeterminada. Sin OneNote como predeterminada.
4. Nada se compra por esta via: si un equipo no esta disponible, la fila queda NO EJECUTADO.

## A. Impresoras de tickets (Epson, Star, CLine: repetir por modelo)

| Necesitas | Conexion | Controlador | Acciones en Runly |
| --- | --- | --- | --- |
| La impresora (80 o 58 mm), papel, un cajon opcional | USB (cola de Windows), LAN (puerto 9100) o Bluetooth/COM segun el modelo; una a la vez | Epson: controlador oficial o genericas; Star y CLine: el del fabricante si el modelo lo pide; anota el origen | Dispositivos > Impresoras: elegir perfil por modelo (Epson/Star/CLine segun el que exista; si no existe el modelo, usar el perfil generico ESC/POS y registrarlo), ancho, columnas, "Ticket de prueba" |
| | | | Confirmar a mano que el papel salio bien (el sistema nunca lo da por hecho) |

Filas (del checklist F04): ticket de prueba con acentos, importes alineados, QR legible y corte; venta real en efectivo sin
duplicado y reimpresion marcada como copia; sin papel y desconexion a mitad = FAILED/UNKNOWN sin reenvio automatico y
resolucion con supervisor; impresora apagada al iniciar no bloquea la venta; impresion GDI con varios ejemplares (anota cuantos
salieron); politica de impresion obligatoria firmada en caja autonoma (bloquea la venta sin impresora cuando esta activa).

## B. Cajon de efectivo
Cajon con cable RJ11/RJ12 a la impresora (o pulso por COM). Una venta en efectivo lo abre una vez; reimprimir no; apertura manual
pide supervisor; mide con el manual del cajon que el pulso configurado no calienta el solenoide.

## C. Lectores y handhelds
Lector USB y uno Bluetooth (modo teclado); handheld Android con DataWedge si lo hay. 50 lecturas seguidas sin truncar ni unir
(anota la pausa maxima del asistente); una lectura durante el cobro o el PIN se rechaza; en Android el intent de DataWedge llega con el
remitente verificado. No se declara compatibilidad por marca.

## D. Basculas
Bascula serie/USB con protocolo documentado. Estable, inestable, cero, negativo, sobrecarga, tara aceptada y rechazada,
desconexion (TIMEOUT/DISCONNECTED y la venta sigue). Una lectura nunca entra sola a la venta.

## E. Pantalla del cliente
Segundo monitor fisico: aparece solo en el elegido, muestra bienvenida/carrito/confirmacion con cambio, se cierra al
desconectarlo y nunca muestra SKU, costos ni operador. (En Android no existe: DISPLAY_UNSUPPORTED.)

## F. Windows: instalacion y operacion
Equipo Windows 10/11 limpio (o perfil de prueba) y el instalador `Runly POS_<version>_x64-setup.exe` con su SHA-256
(`apps/local-runtime/dist/product-<version>/artifacts.json`). Windows mostrara SmartScreen mientras no este firmado (esperado).
1. Instalar para el usuario, abrir, vincular (asistente) contra una instancia de prueba, descargar y vender sin red.
2. Cerrar con el Administrador de tareas con ventas pendientes, volver a abrir: siguen ahi. Desinstalar y reinstalar: siguen ahi.
3. Dispositivos > Caja y Windows: activar kiosco (supervisor), reiniciar Windows, comprobar que vuelve en kiosco; activar
   "Inicio con Windows", cerrar sesion y entrar, comprobar que abre; desactivar ambos.
4. Anota version de Windows y de WebView2.

## G. Android: telefonos y tabletas
Un telefono y una tableta reales (Android 8+), APK de depuracion del candidato vigente (`apps/local-runtime/dist/android-0.11.0-rc.6/Runly POS_0.11.0-rc.6_arm64-debug.apk`, SHA-256 en su `artifacts.json`; solo pruebas: incluye los ajustes de laboratorio) y, para arranque y una venta, la compilacion release firmada por ti desde el AAB (`RUNLY_POS_RC6_CERTIFICATION.md`, F08 fila 4), cable USB con
depuracion habilitada o transferencia del APK. Instalar (permitir origen desconocido para el APK de prueba), vincular, vender sin
red, cerrar la app a la fuerza y reabrir (identidad y ventas intactas), reiniciar el telefono, volver la red y comprobar la
consolidacion. **Camara**: Dispositivos no aplica; en la venta, boton "Camara", leer 20 codigos reales (EAN-13, Code 128, QR),
con poca luz y con codigo danado; si el equipo dice que no puede leer codigos, anotarlo (depende de los servicios de Google).
**Keystore**: el sistema reporta `android-keystore-aes-gcm`; que sea respaldado por hardware solo se confirma en el equipo real.
Bateria: dejar 8 h con la app abierta en reposo y anotar consumo.

## H. Operacion fisica sin red y Edge
Caja Windows y un equipo Edge en la misma red local. Con ventas reales: cortar internet y despues el Edge; vender, devolver
(solo con la autoridad que corresponda), cerrar turno; devolver las redes; verificar consolidacion central sin perdidas ni
duplicados. Laboratorio de 72 h reales: ver `docs/RUNLY_POS_LONG_OFFLINE_F08.md` (la parte automatica ya existe; las 72 h son tuyas).

## I. Aprobacion
Una tabla por modelo con las filas anteriores. La certificacion es de **ese modelo con ese firmware y controlador**.
