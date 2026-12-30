---
title: Canvas
summary: Boards visuales para planos, mapas técnicos, diagramas y distribuciones, con hotspots conectados a los registros de Runly.
---
Runly Canvas es un lienzo infinito para dibujar y anotar sobre planos, mapas, diagramas o documentos PDF, y conectar cada punto con la información real de tu empresa (contactos, empleados, vehículos, inventario, proyectos, tareas, eventos, cuentas o archivos).

Cada **Board** tiene páginas, y cada página tiene capas. Varias personas pueden trabajar en el mismo Board: verás quién está conectado en la barra superior y los cambios de los demás aparecen solos.

### Tipos de Board (plantillas)

Al crear un Board eliges una plantilla. Cada plantilla **prepara el Board para su uso**: crea capas con nombre, configura la cuadrícula y el ajuste a la cuadrícula, elige la herramienta inicial y muestra en la página vacía el primer paso recomendado. Todas las herramientas (formas, textos, hotspots, imágenes y PDF) funcionan en cualquier plantilla, y la cuadrícula se puede cambiar después.

- **En blanco**: lienzo libre para bocetos, ideas o cualquier uso que no encaje en otro tipo.
- **Plano**: plantas de oficinas, bodegas, locales o casas. Inserta el plano como imagen o PDF y marca áreas con rectángulos y puntos con hotspots (tomas electricas, extintores, cámaras).
- **Mapa técnico**: instalaciones y redes (electricidad, agua, datos, maquinaria). Usa hotspots para cada equipo y vinculalos con el artículo de inventario o el vehículo correspondiente.
- **Diagrama**: procesos, flujos y organigramas con rectángulos, rombos (decisiones), flechas y textos.
- **Distribución**: acomodo de espacios y mobiliario (mesas, estantes, puestos de trabajo), por ejemplo para un evento o una reubicación.
- **Revisión de PDF**: inserta las páginas de un PDF y marca observaciones con hotspots, formas y textos encima.

### Capas y elementos

Cada página trae las capas de su plantilla (por ejemplo, un Plano trae **Plano base**, **Mobiliario** y **Hotspots**; una Revisión de PDF trae **Documento**, **Anotaciones** y **Hotspots**). Las imágenes y PDF que insertes van a la capa de fondo de la plantilla (Plano base, Instalaciones, Espacios o Documento); en Revisión de PDF esa capa se bloquea al insertar para que las páginas no se muevan mientras anotas. Los hotspots siempre van a su capa de hotspots.

El panel izquierdo muestra **Páginas** (plegable; la cabecera siempre indica la página activa) y **Capas**: cada capa se despliega con la flecha para ver sus elementos, de arriba hacia abajo en el mismo orden en que se dibujan. Capa y elemento tienen su propio icono de ojo (ocultar) y candado (bloquear) para no moverlos por accidente, y cada elemento tiene un botón **Enfocar** que centra y resalta un momento ese elemento en el lienzo. Arrastra desde el asa (el icono de puntos a la derecha de la fila) para reordenar capas o elementos, o para mover un elemento a otra capa; en pantalla táctil, mantén presionada el asa un momento antes de arrastrar. Al elegir una herramienta de dibujo, Canvas cambia solo a la capa correcta. La ayuda "¿Que es cada capa?", al final del panel, explica el tipo de cada una y está plegada por defecto.

- **Datos Runly**: aquí van los objetos **conectados a datos**. Selecciona una forma y usa "Conectar a datos" en el inspector (o el botón "Insertar datos" de la barra inferior) para ligarla a una ubicación o artículo de inventario, un vehículo, un colaborador, un proyecto, una mesa de POS (se ve libre, ocupada o con cuenta pedida) u otro registro. El objeto muestra el nombre del registro, un resumen y un color según su estado (por ejemplo, una ubicación con equipos en mantenimiento se ve en ámbar) y se actualiza solo cada minuto. Ocultar esta capa oculta todos los datos de la página.

### Renombrar y eliminar páginas o el Board

En el panel de páginas, el menú de cada página (icono de tres puntos) permite **renombrarla** (la fila se vuelve un campo de texto; Enter guarda, Esc cancela, no se guarda si queda vacío) o **eliminarla** junto con sus capas y elementos; no se puede eliminar la única página de un Board.

Desde la tarjeta de un Board en la lista, o desde el botón **Más** de la barra superior del editor, los editores pueden **renombrar el Board**. Solo el propietario puede **eliminarlo**: la eliminación es definitiva y borra páginas, elementos, hotspots, versiones, comentarios, enlaces públicos y archivos del Board; para confirmar hay que escribir el nombre exacto del Board. Si alguien más tiene el Board abierto cuando lo eliminas, vuelve a la lista de Boards con un aviso.

### Acciones rápidas y cambiar forma

Clic derecho sobre el lienzo (o pulsación larga sobre un elemento en pantalla táctil) abre un menú en ese punto: Enfocar, Editar texto o Abrir hotspot según el tipo, Duplicar, Copiar, Cambiar forma, Mover a capa, Traer al frente, Enviar al fondo, Ocultar, Bloquear y Eliminar; sobre el lienzo vacío ofrece Pegar, Seleccionar todo y Ajustar vista. También se abre con Shift+F10 o la tecla de menú del teclado, centrado en la selección. Copiar y pegar también funcionan con Ctrl+C / Ctrl+V.

Cualquier rectángulo, elipse, triángulo o rombo puede **cambiar de forma** a otro de ese mismo grupo, y una línea puede volverse flecha (o al revés), desde el inspector ("Forma") o desde el menú de acciones rápidas; conserva posición, tamaño, color, vínculos y conexiones, y Ctrl+Z lo revierte.

### Donde aparece un registro

En la ficha de un artículo de inventario, la sección **En Canvas** lista los Boards donde ese artículo está conectado o vinculado, con un botón para abrirlos.

### Cuadrícula y ajuste

Sin nada seleccionado, el inspector muestra **Ajustes del Board**: mostrar u ocultar la cuadrícula, su tamaño y **Ajustar a la cuadrícula**. Con el ajuste activo, las formas se alinean a la cuadrícula al dibujarlas, moverlas o cambiar su tamaño; mantén **Alt** mientras arrastras para desactivarlo un momento.

### Polígonos

Los polígonos muestran un punto en cada vértice cuando están seleccionados: arrástralo para moverlo, arrastra el punto pequeño entre dos vértices para agregar uno nuevo y haz doble clic en un vértice para quitarlo.

### Hotspots y registros vinculados

Un hotspot es un pin con información. Al colocarlo se abre su ficha; después se abre con doble clic, con Enter o con el botón del inspector. En la ficha puedes poner título, descripción, estado (Activo, En revisión, Resuelto, Inactivo), color, **icono del pin** (más de 200 iconos recomendados por categoría —seguridad, electricidad, agua, redes, oficina, almacén, mantenimiento, vehículos, personas, lugares y estados— con búsqueda en español, y la librería completa de más de 1800 iconos), **vincular registros de Runly** y **adjuntar archivos** (fotos, fichas técnicas, manuales). Cualquier forma también puede tener registros vinculados desde el inspector; los elementos vinculados muestran un pequeño distintivo en el lienzo.

Los pines se ven del mismo tamaño con cualquier zoom, como en un mapa, y su punta marca el lugar exacto. En el inspector puedes elegir su tamaño (pequeño, mediano o grande) o la escala "Crece con el plano" para que el pin cubra un elemento del plano y se pueda redimensionar.

### Imágenes y PDF

Con el botón de insertar (o la tecla I) subes una imagen o un PDF. De un PDF con varias páginas eliges cuáles colocar; cada página queda como imagen nítida en el lienzo, detrás de las formas, y el PDF original se guarda como referencia. Al acercarte a una página de PDF, Canvas la vuelve a dibujar desde el PDF original con más resolución para que se lean los detalles.

### Mapas

La plantilla **Mapa de sitio** (o "Fondo de mapa..." en el menú de escala) pone un mapa de OpenStreetMap detrás de la página. Busca una dirección o lugar y el mapa se moverá y hará zoom junto con el lienzo. En una página con mapa las medidas salen en metros sin calibrar. El mapa no aparece en exportaciones, miniaturas ni enlaces públicos.

### Planos DXF y DWG

Puedes insertar un plano de AutoCAD en **DXF** o **DWG** con el botón de insertar. Un DWG se convierte una sola vez al insertarlo (abrir el tablero después no lo vuelve a convertir); si la instancia no tiene el convertidor de DWG instalado, Runly te pide exportar el plano a DXF desde AutoCAD. Los planos son de solo consulta: no se editan sus líneas dentro de Canvas. Canvas lo dibuja como imagen en la capa de fondo y, si el archivo declara sus unidades (milímetros, centímetros, metros, pulgadas o pies), la página queda calibrada automáticamente.

### Escala y medidas

Con **Calibrar escala** (junto a los controles de zoom) trazas una línea sobre una medida conocida del plano, por ejemplo una pared de 5 m, y escribes su longitud real. Desde entonces la herramienta **Medir** (tecla M) muestra distancias en metros, centímetros, milímetros o pies, y el inspector muestra ancho, alto, área y perímetro de cada forma. Cada página tiene su propia escala.

### Alinear y distribuir

Con varios elementos seleccionados, la sección **Alinear** del inspector los alinea por la izquierda, el centro, la derecha, arriba, en medio o abajo, y los distribuye con espacios iguales (mínimo tres).

### Conectores

Si sueltas el inicio o el final de una línea o flecha sobre una forma, queda **conectada**: al mover o cambiar el tamaño de la forma, la flecha la sigue. Arrastra el extremo fuera de la forma para desconectarlo.

### Bibliotecas

El botón **Biblioteca** (icono de libro) de la barra inferior abre un panel con elementos reutilizables, personales o de la empresa. Puedes importar bibliotecas .excalidrawlib descargadas de libraries.excalidraw.com (revisa la licencia de cada una antes de usarla), iconos SVG sueltos o un ZIP con varios SVG (por ejemplo un paquete de iconos de redes o de nube); cada SVG queda como un elemento de imagen. Usa **Agregar** para importar o crear una biblioteca vacía, o arrastra los archivos directamente sobre el panel. Si no eliges una biblioteca al importar, se crea una nueva con el nombre del archivo. El botón **?** del panel explica cada formato y dónde conseguir bibliotecas. Desde el menú de cada biblioteca puedes importar más archivos, renombrarla, compartirla con la empresa o eliminarla; lo que ya insertaste en tus Boards no se pierde al eliminarla. Para cambiar el tamaño de un elemento insertado, selecciónalo completo y arrastra una esquina del recuadro.

Haz clic en un elemento para insertarlo en el centro de la vista, o arrástralo al lienzo para soltarlo en un punto exacto. Desde el menú de acciones rápidas o desde el inspector (un elemento o varios), **Guardar en biblioteca** guarda la selección como un elemento nuevo, listo para reutilizar en cualquier Board.

Cada biblioteca puede ser **Personal** (solo tu la ves) o de **Empresa** (todo el equipo la ve); cambiar una biblioteca a Empresa requiere el permiso correspondiente. Desde el menú de cada biblioteca puedes renombrarla, cambiar su alcance o eliminarla.

### Exportar

El menú **Exportar** de la barra superior descarga la página actual como imagen PNG o como PDF listo para imprimir, con el nombre del Board, la fecha y la escala.

### Trabajo en equipo en vivo

Cuando otra persona edita el mismo Board ves su **cursor con su nombre** y un contorno de su color alrededor de lo que tiene seleccionado. Sus cambios aparecen al instante sin recargar. Si ustedes dos cambian el mismo elemento casi al mismo tiempo, se guarda el primero y al otro le aparece un aviso con la versión más reciente.

### Versiones

El botón **Versiones** de la barra superior guarda el estado completo del Board con un nombre opcional (por ejemplo "Antes de reacomodar"). El propietario puede **restaurar** cualquier versión; antes de restaurar se guarda automáticamente una versión del estado actual, así que nada se pierde. Se conservan las últimas 100 versiones.

### Miniaturas

La lista de Boards muestra una miniatura de cada Board. Se actualiza sola unos segundos después de que dejas de editar. Si un Board todavía no tiene miniatura, se crea sola unos segundos después de abrirlo.

### Buscar y filtrar

El buscador de la lista de Boards encuentra un Board por su nombre, descripción, páginas, hotspots, textos del lienzo y registros vinculados; no importan mayúsculas ni acentos y tolera errores de dedo. Cada resultado indica dónde coincidió. Los filtros permiten ver solo ciertas plantillas, tus Boards o los compartidos contigo, por fecha de actualización, y ordenar por recientes, nombre o antigüedad.

### Compartir y accesos

Usa el botón **Compartir** de la barra superior del Board.

- **Personas**: el propietario agrega miembros de la empresa y elige su rol. **Editor** dibuja y edita todo; **Comentarista** ve el Board, abre hotspots y adjunta archivos; **Lector** solo ve y abre hotspots. El rol se puede cambiar o quitar en cualquier momento. La persona necesita el permiso "Ver Boards" del módulo.
- **Enlace público**: el propietario crea enlaces de solo visualización para personas sin cuenta en Runly, con nombre, fecha de vencimiento y máximo de aperturas opcionales; se copian, se muestran como código QR y se revocan cuando quieras. Quien abre el enlace puede recorrer el Board, hacer zoom, cambiar de página y tocar los hotspots para ver su título, descripción, estado e icono. No ve archivos adjuntos, registros vinculados, capas ocultas ni colaboradores, y no puede editar nada.
- Lectores y comentaristas ven el Board en **modo solo lectura**: no aparecen las herramientas de dibujo y tocar un hotspot abre su ficha de consulta.
- "Conectados ahora", en el inspector, muestra quién tiene el Board abierto en este momento; no es la lista de accesos (esa está en Compartir).

### Con MirAI

Con la pestaña de MirAI abierta puedes pedirle, por ejemplo:

- "Que tipo de Board me conviene para el plano de la bodega"
- "Que Boards tengo y cuáles se editaron esta semana"
- "Resume el Board Planta baja: cuántas páginas, hotspots y registros vinculados tiene"
- "Que hotspots están en revisión"
- "Busca el hotspot del tablero eléctrico"
- "Crea un Board de tipo plano llamado Bodega norte"
- "Marca como resuelto el hotspot Fuga en bano"
- "Ponle el icono de extintor al hotspot Pasillo norte"

Si tienes un Board abierto, MirAI sabe cuál es: puedes preguntar por "este Board" sin repetir su nombre. Para crear o cambiar algo te muestra una tarjeta para confirmar antes de guardar.

### Alcances y límites

- Deshacer y rehacer (Ctrl+Z / Ctrl+Shift+Z) cubren lo que haces en el lienzo durante la sesión abierta, incluido ocultar, bloquear o cambiar de forma un elemento; los cambios de la ficha del hotspot y ocultar o bloquear una capa completa no se deshacen.
- Solo ves los Boards que creaste o que te compartieron; en la lista, los compartidos muestran tu rol.
- MirAI no dibuja ni mueve formas; consulta Boards y hotspots, crea Boards y actualiza hotspots.
