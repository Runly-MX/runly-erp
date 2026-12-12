# Contratos Android pendientes del Device Hub

Estado: F04-E (2026-12-12). **No existe un Runly POS Android.** Lo único implementado es el adaptador de captura por intent (`apps/desktop/src-tauri/gen/android`, paquete `com.racoondevs.runlyerp.scan`, F04-C), probado en JVM (4/4), sin emulador, sin dispositivo y sin conexión al webview. Este documento fija los contratos que una fase Android deberá cumplir.

| Área | Estado | Contrato pendiente |
|---|---|---|
| Captura DataWedge | Adaptador implementado (extras verificados en techdocs.zebra.com) | Puente al webview: plugin Tauri que entregue cada lectura al motor de escaneo compartido (`submit`) con `origin: ANDROID_INTENT`, remitente verificado (API 34+) y los mismos bloqueos sensibles que Windows. Perfil DataWedge con acción configurada por el administrador |
| Intent genérico (otros fabricantes) | Ruta configurable implementada | Nombres de extras solo desde documentación oficial o el dispositivo; nunca inferidos |
| HID (lector como teclado) | Ruta del motor de teclado (webview) | Medir pausas reales en el webview Android; mismo perfil de lector |
| Bluetooth Classic | No implementado en Android | Impresión ESC/POS por SPP con permiso `BLUETOOTH_CONNECT` (Android 12+), emparejamiento por el sistema, dispositivo elegido explícitamente |
| BLE | No soportado (tampoco en Windows) | Fuera de alcance hasta tener un perfil de dispositivo concreto |
| Impresión | No implementada en Android | Reusar el modelo intermedio de recibos y la cola persistente; nunca impresión silenciosa desde una vista web sin el runtime nativo |
| Almacenamiento | El runtime local (SQLite cifrado, identidad sellada) es Windows (DPAPI) | Equivalente con Android Keystore; mismas reglas de identidad, revocación y respaldo |
| Permisos | Solo los del adaptador | Declarar por función, pedirlos en contexto, degradar sin el permiso |
| Integración nativa / WebView | Sin puente | Capacidades por ventana como en Windows: la página no recibe comandos genéricos de hardware |
| Ciclo de vida | Registro dinámico del receptor | Registrar/desregistrar con el ciclo de la actividad; sin receptor en el manifiesto (una difusión nunca arranca la app); lecturas en segundo plano descartadas |

Bloqueos para un recorrido Android completo (de F04-C, sin cambios): puente al webview, app POS Android, perfil DataWedge en un equipo Zebra, nombres de otros fabricantes, SDKs propietarios con licencia.
