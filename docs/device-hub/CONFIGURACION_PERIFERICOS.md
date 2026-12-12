# Guía de configuración de periféricos de Runly POS (Device Hub)

Para: administradores de tienda y personal de implantación. Estado: F04-E (2026-12-12). Todo lo que describe esta guía está implementado y probado con dispositivos **simulados o controlados**; ningún modelo físico está certificado (ver `MATRIZ_COMPATIBILIDAD.md`).

## 1. Dónde se configura

Runly POS, menú de la caja, sección **Dispositivos de la caja** (Device Hub). Se necesita un operador con la capacidad `printer.manage` (supervisor o administrador). Un cajero puede ver el estado y usar los dispositivos, pero no configurarlos ni exportar el diagnóstico.

Pestañas, en este orden:

| Pestaña | Equivale a | Qué se configura |
|---|---|---|
| Impresoras (tickets) | Impresoras | Impresora del terminal (Windows), impresoras LAN y Bluetooth Classic, propósito de cada una (venta, devolución, cierre) y alterna |
| Cajón de dinero | Cajones | Cajón conectado a una impresora, pin, pulso, cuándo se abre y quién puede abrirlo a mano |
| Lectores | Lectores | Perfiles de lectura por teclado (prefijo, sufijo, longitudes, pausa máxima) con asistente de prueba |
| Básculas | Básculas | Puerto COM, protocolo MT-SICS, serie, espera, unidad, tara |
| Pantalla del cliente | Pantallas | Monitor, modo (pantalla completa o ventana), bienvenida, regreso a bienvenida |
| Etiquetas | Etiquetas | Impresora de etiquetas ZPL o TSPL, perfil de etiqueta, confirmación de la etiqueta de prueba |
| Trabajos e incidencias | Actividad | Cola de impresión y acciones de cajón, resolución de resultados desconocidos |
| Diagnóstico | Diagnóstico | Informe unificado y exportación saneada |

Todo se hace desde la pantalla: nunca hay que editar archivos.

## 2. Qué significa cada indicador (no hay un único "verde")

Cada dispositivo muestra varias evidencias separadas, siempre escritas:

| Indicador | Significa | No significa |
|---|---|---|
| Configurado | Está guardado para esta empresa y esta caja | Que exista ni que funcione |
| Detectado por Windows | Windows lista la impresora, el puerto COM o el monitor ahora mismo | Que imprima o pese |
| No detectado ahora | Estaba configurado pero Windows ya no lo lista | Que esté roto (puede estar apagado) |
| Sin detección automática | Transporte que Windows no puede listar (LAN, cajón) | Que falle |
| Accesible | La última lectura o envío respondió | Que el papel saliera |
| Simulado (laboratorio) | Destino de prueba controlado | Un dispositivo real |
| Trabajo enviado | El transporte aceptó los bytes | Que se imprimiera |
| N con resultado desconocido | Envíos cuyo resultado no se pudo saber; nunca se repiten solos | Un fallo seguro |
| Confirmado por una persona | Alguien con permiso declaró haber visto el resultado | Certificación del modelo |
| Sin certificación física | Siempre presente en F04 | - |

Además se ven la última comprobación (hace cuánto) y las restricciones del dispositivo.

## 3. Flujo recomendado de alta

1. Impresora de tickets: elegir la impresora de Windows del terminal **por nombre** (nunca se toma la predeterminada ni la primera). Impresoras virtuales (OneNote, PDF, XPS, Fax) se rechazan. Para LAN: dirección privada y puerto 9100-9109; para Bluetooth Classic: el puerto COM virtual que Windows creó al emparejar.
2. Propósitos: asignar la impresora de venta y, si existe, una alterna.
3. Cajón: elegir la impresora a la que está conectado, pin (2 o 5) y cuándo se abre (venta en efectivo). La apertura manual pide supervisor por defecto.
4. Lector: abrir el asistente, leer un código de prueba, aceptar el sufijo y la pausa sugeridos, probar lecturas consecutivas y guardar.
5. Báscula: elegir el puerto COM, MT-SICS, parámetros de serie según el manual de la báscula, unidad. Hacer una lectura de prueba. La venta por peso **no** está habilitada (ver `ESPEC_VENTA_POR_PESO.md`).
6. Pantalla del cliente: elegir el monitor explícitamente y probar la proyección.
7. Etiquetas: impresora, lenguaje (ZPL o TSPL), resolución y tamaño; imprimir la etiqueta de prueba y confirmarla solo si se vio correcta.

## 4. Persistencia: qué se conserva y qué no

| Situación | Comportamiento | Evidencia |
|---|---|---|
| Reinicio del POS o del equipo | Toda la configuración, propósitos, perfiles y confirmaciones vuelven | Lab integrado W8 |
| Cambio de operador | La configuración es de la caja, no del operador | Lab integrado W1/W8 |
| Cambio de caja (terminal) | La caja nueva empieza sin dispositivos; los de la anterior no se heredan; la pantalla del cliente se cierra; el catálogo se reconstruye | Lab integrado S1 |
| Cambio de empresa | Requiere aprovisionar de nuevo: cada consulta filtra por empresa y caja, nada se comparte | Código (todas las consultas por `company_id` y `terminal_id`); sin lab dedicado de dos empresas |
| Dispositivo desconectado | Queda configurado y se marca "No detectado ahora"; una lectura de báscula termina en TIMEOUT sin bloquear la venta | `device_evidence` (prueba Rust), lab integrado C3 |
| Perfil de lector borrado | El POS vuelve al perfil de teclado por omisión | `scan.js` (perfil por omisión) |
| Cambio de dirección de red | Se edita la impresora LAN (versión con conflicto) | Lab F04-B |
| Puerto COM no disponible | "No detectado ahora"; las lecturas fallan con error explícito | `device_evidence`, lab de básculas |
| Monitor retirado | La ventana del cliente se cierra en vez de moverse a la pantalla del operador | Lab F04-D display |
| Actualización de versión | La migración local conserva configuración, trabajos y estados | Pruebas de actualización v12, v13, v15 (F04-D) |

## 5. Exportar e importar configuración

- **Exportar diagnóstico**: sí (pestaña Diagnóstico). Sale saneado: sin direcciones, puertos, nombres de puertos, monitores ni impresoras, sin PIN, sin texto de bienvenida y sin códigos de producto. Sirve para soporte, no para restaurar.
- **Importar configuración**: no existe, a propósito. Una configuración importada podría autorizar destinos nuevos (una dirección de red o una impresora) sin que un supervisor los elija en esta caja. Si en el futuro se agrega, debe importar solo perfiles sin destino y exigir que un supervisor elija cada destino en la caja.
- Nada de lo exportado contiene secretos.

## 6. Lo que esta guía no cubre

Instalación de controladores, cambio de impresora predeterminada, emparejamiento Bluetooth y configuración de Windows: se hacen fuera de Runly y no se automatizan.
