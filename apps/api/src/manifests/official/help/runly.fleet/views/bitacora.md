---
viewKey: /app/m/runly.fleet/logbook
title: Bitácora
summary: Odómetro, combustible y uso de cada vehículo.
---
Aquí queda quién usó cada vehículo, cuánto recorrió y cuánto consumió. También la encuentras en la pestaña Bitácora de cada vehículo.

- **Registrar carga**: litros, importe y odómetro al momento de cargar. Puedes adjuntar la foto del ticket.
- **Dar salida**: quién se lleva el vehículo, con qué kilometraje y a dónde va. Mientras no regrese aparece en "En uso ahora".
- **Recibir**: el odómetro con el que regresó. Los kilómetros se calculan solos.
- **Anotar odómetro**: una lectura suelta, sin carga ni viaje.

### Cómo leer el recorrido

La línea va por kilómetros, no por fechas. Cada color es un chofer y lo rayado son kilómetros que nadie registró. Los círculos son cargas de combustible, más altos mientras más litros, y las llaves son reportes de mantenimiento. Toca cualquiera para ver su detalle.

### Cómo se calcula

- **Rendimiento**: kilómetros entre dos tanques llenos, entre los litros cargados después del primero. Las cargas parciales se suman. Con una sola carga todavía no se puede medir.
- **Consumo alto**: un tanque que rindió 20% menos que el promedio del propio vehículo. Necesita al menos tres mediciones anteriores.
- **Combustible por km**: gasto en combustible del periodo entre los kilómetros recorridos.
- El odómetro no puede bajar. Si una lectura no cuadra, el mensaje indica contra cuál choca para que corrijas la equivocada.
- Si olvidaste registrar una carga, márcalo en la siguiente: la medición empieza de nuevo y no da un rendimiento falso.

### Reportes

"Descargar" genera un PDF o un Excel con los filtros que tengas puestos: por vehículo, por chofer y todos los registros.

En Resumen también verás los servicios pendientes por kilometraje y los vehículos que consumen más de lo normal.

### Cambiar el odómetro

Si el odómetro se reinició o cambiaste el aparato:

- Toca **Anotar odómetro** y activa **Se cambió el odómetro**.
- Escribe **Última lectura del odómetro anterior** y **El odómetro nuevo empieza en** (normalmente 0).
- Toca **Registrar cambio**. Los kilómetros, el rendimiento y los avisos de servicio siguen contando sin saltos.
- En el recorrido aparece una marca con el icono de odómetro.

El vehículo debe estar recibido. Para quitar un cambio, primero elimina los registros posteriores.

### Capacidad del tanque

Se escribe en la ficha del vehículo, en el campo **Capacidad del tanque (L)**. Si una carga supera esa capacidad por más de 5%, la pantalla avisa, pero deja guardarla. La carga queda marcada con "Más litros que el tanque" y el Resumen de Flota muestra un aviso durante 30 días.

### Pasar el gasto a Ledger

El botón **Ledger**, junto a **Descargar**, lo ven quienes pueden corregir la bitácora y registrar movimientos en Ledger.

- Activa **Registrar las cargas en Ledger** y elige la cuenta, la categoría (opcional) y **Desde**.
- Cada carga con importe desde esa fecha crea un retiro "Combustible" con la placa del vehículo.
- Si corriges la carga, el movimiento se corrige. Si la eliminas, el movimiento se anula.
- Si anulas el movimiento en Ledger, la carga no lo vuelve a crear.
- **Pasar pendientes** registra las cargas anteriores que falten, hasta 500 por vez.
- Desde el menú de la carga, **Ver en Ledger** abre la cuenta.

El importe se registra en la moneda de la cuenta elegida, sin conversión.

### Con MirAI

Con la pestaña de MirAI abierta puedes preguntar, por ejemplo, "¿Quién trae la Hilux?" o "¿Cuánto gastamos en gasolina este mes?". También puedes pedirle que registre una carga, dé salida o reciba un vehículo, o anote el odómetro. MirAI siempre muestra una vista previa y espera tu confirmación antes de guardar.
