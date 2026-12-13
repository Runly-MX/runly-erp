# Certificación integrada MI01-E

Fecha: 2026-12-13 (México). Laboratorios sintéticos locales y secuenciales: producto/SQL/rendimiento y matriz de navegadores, con la misma fuente funcional y build de producción. Sin tráfico a proveedores comerciales, publicación ni despliegue. Los resultados acreditan este candidato en esos laboratorios, no certificación de producción.

MI01: **COMPLETA para el alcance A–E de laboratorio, con limitaciones operativas explícitas**. Certificación integrada: **APROBADA CON CONDICIONES**. Piloto: **APTO CON CONDICIONES**. Producción: **PENDIENTE DE VALIDACIÓN Y AUTORIZACIÓN**. MI02: **APTO CON CONDICIONES**, sin iniciar su implementación.

Base de la sesión: `8a1e22cf7006529470293e4cc9fc73f6c9c7fb21`. Candidato de fuentes y harness: `aac3b1086c03dd3bbbefd96e5bc6c4c96a26b66a`. Última corrección funcional: `656c161ec`. Build frontend: `656c161ecb0c8748fe06fcdf5207e51a13b08d36`; las fuentes frontend del candidato son iguales a las de ese build. La verificación contiene hashes de 58 archivos de producción antes/después y confirma estabilidad: true. Un commit posterior exclusivamente documental no supone otra compilación.

ERP completo: frontend Vite de producción, proceso normal Hono, todas las migraciones y seed normal, PostgreSQL 18, GoTrue real y Storage real. Ocho identidades creadas por GoTrue, contraseñas aleatorias en memoria, membresías y RBAC propios del ERP; no tokens de sesión fabricados. Los JWT de servicio/anon del laboratorio son configuración de la infraestructura desechable. Realtime tiene primitivas SQL mínimas requeridas por migraciones, pero no se levantó su servidor: no se acredita entrega WebSocket.

Proveedor simulado por HTTP local con protocolo de chat completions y SSE. Los fixtures de transporte y tests unitarios son evidencia separada de la integración autenticada. Egreso del proceso de prueba y navegador limitado a loopback. Ningún dato privado ni archivo .env real se copió al laboratorio.

Pruebas: 541/541 Node TAP, 0 omitidas, 9 comprobaciones SQL y 30 comprobaciones de producto. No sumar el test padre de transporte como otro escenario: son 19 escenarios HTTP y 20 entradas TAP. Matriz, métricas, límites y kit de piloto en documentos 27–33.

Condiciones para piloto: ventana autorizada, respaldo verificado, imágenes inmutables del candidato, prueba del proveedor contratado sin datos privados iniciales, revisión de claves/saldo/catálogo/políticas/privacidad, Realtime y clientes reales del piloto. No se declara compatibilidad física con Safari/iPhone/Android/Windows nativo por pruebas de motores de escritorio. No se inicia MI02 ni se liberan instaladores automáticamente.


Cierre administrativo: **pendiente de limpieza manual**. La revisión automática rechazó retirar build/caché propios con «blocked by policy»; quedan 243685564 bytes lógicos regenerables, sin reintentos. Servicios, contenedores, red y volumen del laboratorio ya fueron retirados. Ver [recursos y almacenamiento](34-MI01E-RESOURCES.md). Este pendiente se distingue del veredicto técnico de MI01.
