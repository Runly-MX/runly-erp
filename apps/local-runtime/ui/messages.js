// One place for what the register says when something fails while it is linked, renewed or prepared. Each text says what
// happened and what to do next, in the words of whoever sells; the code stays visible only when nobody foresaw it.
(() => {
  const TEXT = {
    ADDRESS_INVALID: 'Revisa la dirección: debe ser como tu-tienda.com', HTTPS_REQUIRED: 'La dirección debe empezar con https://',
    INSTANCE_NOT_FOUND: 'Esa dirección existe, pero ahí no encontramos Runly. Copia la dirección que ves en el navegador cuando entras a Runly.',
    UNREACHABLE: 'No pudimos llegar a esa dirección. Revisa que esté bien escrita y que haya internet.', TIMEOUT: 'Runly tardó demasiado en responder. Vuelve a intentarlo en un momento.',
    TLS_CERTIFICATE_REJECTED: 'No pudimos comprobar que ese servidor sea el tuyo, así que no enviamos tu contraseña. Revisa la dirección, y la fecha y hora de este equipo.',
    LOGIN_FAILED: 'El correo o usuario y la contraseña no coinciden. Vuelve a escribirlos.', LOGIN_THROTTLED: 'Hubo muchos intentos seguidos. Espera unos minutos y vuelve a probar.',
    PERMISSION_DENIED: 'Tu usuario no tiene permiso para conectar cajas en esta empresa. Pídeselo a un administrador.',
    SCHEMA_INCOMPATIBLE: 'Tu Runly necesita actualizarse antes de conectar cajas.', WRONG_INSTANCE: 'Este equipo ya pertenece a otro Runly. Para cambiarlo, usa «Empezar de cero».',
    PIN_DIFFERENT: 'Los dos PIN no son iguales. Escríbelos otra vez.', PIN_FORMAT: 'El PIN lleva de 6 a 12 números y no pueden ser todos iguales.', NO_OPERATORS: 'Elige al menos a una persona para usar la caja.',
    NO_CAPABILITIES: 'Tu Runly todavía no permite vender desde esta aplicación.', BAD_RESPONSE: 'La respuesta no fue la esperada. Vuelve a intentarlo.',
    REVOKED: 'Esta caja fue desconectada desde Runly.', RECOVER_PENDING_FIRST: 'Esta caja guarda ventas que todavía no llegan a Runly. Recupéralas primero; después podrás volver a conectarla.',
    COMPANY_CHANGE_PENDING_WORK: 'Hay ventas de otra empresa sin enviar. Sincronízalas antes de cambiar de empresa.', INSTANCE_URL_MISSING: 'Esta caja no tiene guardada la dirección de tu Runly.',
    UNKNOWN_USER: 'Esa persona no tiene acceso a esta caja. Agrégala en Configuración > Cajeros.',
    NOBODY_TO_ADD: 'Todas las personas que pueden vender ya están en esta caja. Para sumar a alguien más, agrégalo en Runly: Punto de venta > Administración > Cajeros.',
    USER_NOT_ELIGIBLE: 'Esa persona ya no tiene permiso para vender en esta empresa. Revisa su rol en Runly.', LAST_USER: 'La caja necesita al menos una persona. Agrega a otra antes de quitar a esta.',
    CHARGE_IN_PROGRESS: 'Hay un cobro o una devolución sin terminar. Termínalo y vuelve a intentarlo.', PEOPLE_UNSUPPORTED: 'Tu Runly necesita actualizarse para cambiar los cajeros desde aquí.',
    PERSON_INVALID: 'Revisa el nombre y los apellidos: cada uno lleva de 1 a 80 letras.', EMPLOYEE_INACTIVE: 'Esa persona o su cuenta están desactivadas. Revísala en Recursos Humanos.',
    ACCOUNT_IN_USE: 'La cuenta de esa persona ya está registrada con otro cajero. Revísalo en Runly: Punto de venta > Administración > Cajeros.', HR_REJECTED: 'Recursos Humanos no aceptó los datos. Agrega a la persona desde Runly en la web.',
    HTTP_403: 'Tu usuario no tiene permiso para hacer esto. Pídeselo a un administrador.',
    EXPIRED: 'El permiso para vender venció. Renuévalo y sigue vendiendo.', NO_SERIES: 'Falta crear los folios de esta caja en Runly: Punto de venta > Administración > Cajas.',
    EDGE_FINGERPRINT_INVALID: 'La huella del servidor lleva 64 letras y números. Cópiala de la administración del servidor local.',
    EDGE_MISMATCH: 'Ese servidor no coincide con la huella o con la empresa. No conectamos nada.', EDGE_LINKED: 'Esta caja ya trabaja con otro servidor local. Un administrador puede desconectarla.',
    RESET_PENDING_WORK: 'Todavía hay ventas sin enviar. Conecta la caja a internet y espera a que diga «En línea»; después podrás empezar de cero.', RESET_TILL_OPEN: 'La caja sigue abierta. Haz el corte primero.',
    RESET_CONTINGENCY: 'La caja está trabajando sin su servidor local. Regrésala a su operación normal primero.', RESET_CONFIRM: 'Marca la casilla para confirmar.', STORAGE_UNAVAILABLE: 'No se pueden leer los datos de este equipo. Pide ayuda a soporte antes de hacer cambios.',
    CONFIG_INVALID: 'Ese archivo no es una configuración de Runly POS.', CONFIG_VERSION: 'Ese archivo es de otra versión de Runly POS. Actualiza la aplicación y vuelve a intentarlo.',
    EDGE_SCOPE: 'Ese servidor local solo conecta cajas de su propia sucursal.',
  }
  const code = (e) => String(e?.message ?? e).replace(/^Error: /, '')
  window.runlyMessage = (e) => { const c = code(e); if (c.startsWith('NOT_AUTHORIZED')) return 'Esto lo autoriza un supervisor o un administrador con su cuenta.'; return TEXT[c] ?? `No se pudo completar. Vuelve a intentarlo; si sigue igual, comparte este código con soporte: ${c}` }
})()
