# Runly POS en Windows: kiosco, inicio automatico y actualizacion (F06/F07)

El kiosco es un bloqueo de la aplicacion, no una frontera de seguridad del sistema operativo. Para impedir Alt+Tab, el
escritorio o el Administrador de tareas usa una cuenta de Windows restringida o el acceso asignado de Windows.

- **Kiosco.** Un supervisor con sesion (`device.recover`) lo activa o desactiva en Dispositivos > Caja y Windows. Pantalla
  completa, la ventana no se cierra desde el teclado ni la barra de titulo, y el estado sobrevive a reinicios (`shell.json` en
  el directorio de datos de la caja). Un cajero no puede activarlo ni salir. La autorizacion la decide Rust, no la interfaz.
- **Inicio con Windows.** Valor `RunlyPOS` en `HKCU\...\Run` (solo el usuario actual, sin servicio ni cambios de maquina);
  reversible desde la misma pantalla. Los laboratorios usan `RunlyPOS-Lab`.
- **Preparacion.** Al abrir una caja vinculada que no puede vender (catalogo incompleto, autorizacion vencida, folios agotados,
  reloj retrocedido, almacenamiento danado), el asistente retoma en el paso de preparacion con la causa y la salida de cada
  bloqueo. "Ir a la caja" solo falla de forma segura: el runtime sigue negando ventas sin autoridad valida.
- **Actualizacion.** Contrato: la actualizacion se instala sobre la version actual con el instalador (NSIS, por usuario); el
  directorio de datos nunca se toca (desinstalar tampoco). `shell_update_check` registra la ultima version y el esquema local
  y bloquea abrir los datos con una version mas antigua que su esquema. La actualizacion automatica firmada llega con F08.
  Evidencia: `install-lab.mjs` (0.9.0-rc.2 a 0.10.0-rc.1) conserva identidad, turno abierto y 5 ventas pendientes, desinstala y
  reinstala sin perder ni duplicar nada.
- **Identidad.** Nombre "Runly POS", identificador `mx.runly.pos`, iconos de marca Runly. No existe un logotipo definitivo
  de Runly POS: el icono actual es provisional (marca Runly) y se sustituye en `src-tauri/icons` cuando exista.
