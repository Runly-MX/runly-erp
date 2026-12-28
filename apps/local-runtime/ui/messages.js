// One place for what the register says when something fails while it is linked, renewed or prepared. Each text says what
// happened and what to do next, in the words of whoever sells; the code stays visible only when nobody foresaw it.
(() => {
  const TEXT = {
    ADDRESS_INVALID: 'Revisa la dirección: debe ser como https://tu-tienda.com', HTTPS_REQUIRED: 'La dirección debe empezar con https://',
    INSTANCE_NOT_FOUND: 'Esa dirección existe, pero ahí no encontramos Runly. Copia la dirección que ves en el navegador cuando entras a Runly.',
    UNREACHABLE: 'No pudimos llegar a esa dirección. Revisa que esté bien escrita y que haya internet.', TIMEOUT: 'Runly tardó demasiado en responder. Vuelve a intentarlo en un momento.',
    TLS_CERTIFICATE_REJECTED: 'No pudimos comprobar que ese servidor sea el tuyo, así que no enviamos tu contraseña. Revisa la dirección, y la fecha y hora de este equipo.',
    LOGIN_FAILED: 'El correo o la contraseña no coinciden. Vuelve a escribirlos.', LOGIN_THROTTLED: 'Hubo muchos intentos seguidos. Espera unos minutos y vuelve a probar.',
    PERMISSION_DENIED: 'Tu usuario no tiene permiso para conectar cajas en esta empresa. Pídeselo a un administrador.',
    SCHEMA_INCOMPATIBLE: 'Tu Runly necesita actualizarse antes de conectar cajas.', WRONG_INSTANCE: 'Esta caja ya pertenece a otro Runly.',
    PIN_DIFFERENT: 'Los dos PIN no son iguales. Escríbelos otra vez.', PIN_FORMAT: 'El PIN lleva de 6 a 12 números y no pueden ser todos iguales.', NO_OPERATORS: 'Elige al menos a una persona para usar la caja.',
    NO_CAPABILITIES: 'Tu Runly todavía no permite vender desde esta aplicación.', BAD_RESPONSE: 'La respuesta no fue la esperada. Vuelve a intentarlo.',
    REVOKED: 'Esta caja fue desconectada desde Runly.', RECOVER_PENDING_FIRST: 'Esta caja guarda ventas que todavía no llegan a Runly. Recupéralas primero; después podrás volver a conectarla.',
    COMPANY_CHANGE_PENDING_WORK: 'Hay ventas de otra empresa sin enviar. Sincronízalas antes de cambiar de empresa.', INSTANCE_URL_MISSING: 'Esta caja no tiene guardada la dirección de tu Runly.',
    UNKNOWN_USER: 'Esa persona no tiene acceso a esta caja. Dale permiso en Runly y renueva la autorización.',
    EXPIRED: 'El permiso para vender venció. Renuévalo y sigue vendiendo.', NO_SERIES: 'Falta crear los folios de esta caja en Runly: Punto de venta > Administración > Cajas y pagos.',
    EDGE_FINGERPRINT_INVALID: 'La huella del servidor lleva 64 letras y números. Cópiala de la administración del servidor local.',
    EDGE_MISMATCH: 'Ese servidor no coincide con la huella o con la empresa. No conectamos nada.', EDGE_LINKED: 'Esta caja ya trabaja con otro servidor local. Un administrador puede desconectarla.',
    EDGE_SCOPE: 'Ese servidor local solo conecta cajas de su propia sucursal.',
  }
  const code = (e) => String(e?.message ?? e).replace(/^Error: /, '')
  window.runlyMessage = (e) => { const c = code(e); return TEXT[c] ?? `No se pudo completar. Vuelve a intentarlo; si sigue igual, comparte este código con soporte: ${c}` }
})()
