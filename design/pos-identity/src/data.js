// Fictitious data shared by the three concepts. Prices in cents; quantities in thousandths.
export const STORE = { name: 'Mercado Nogal', branch: 'Sucursal Centro', till: 'Caja 2' }
export const NOW = '15:42'
export const TODAY = 'Jueves 17 de diciembre'

export const CATEGORIES = [
  ['all', 'Todo'], ['fav', 'Más vendidos'], ['cafe', 'Café y té'], ['lacteos', 'Lácteos'], ['pan', 'Panadería'],
  ['frutas', 'Frutas y verduras'], ['despensa', 'Despensa'], ['bebidas', 'Bebidas'], ['hogar', 'Hogar'],
]

const p = (id, name, size, price, cat, art, c, c2, stock, code, extra = {}) => ({ id, name, size, price, cat, art, c, c2, stock, code, ...extra })
export const PRODUCTS = [
  p('cafe', 'Café de altura', '500 g', 18900, 'cafe', 'bag', '#7a4a32', '#f1dfc8', 24, '7501055301', { fav: 1 }),
  p('leche', 'Leche entera', '1 L', 3150, 'lacteos', 'carton', '#3f7fd0', '#ffffff', 86, '7501055302', { fav: 1, promo: { n: 3, pay: 2, label: '3 x 2 en leche' } }),
  p('masa', 'Pan de masa madre', 'Pieza', 7800, 'pan', 'loaf', '#c98a4b', '#f3d9b1', 11, '7501055303', { fav: 1 }),
  p('aguacate', 'Aguacate Hass', 'por kg', 8990, 'frutas', 'avocado', '#4d7a3a', '#dbe39a', 18.4, '2000000041', { fav: 1, kg: 1 }),
  p('agua', 'Agua mineral', '600 ml', 1900, 'bebidas', 'water', '#5fb3c9', '#e8f8fb', 140, '7501055305', { fav: 1, iva: 1, promo: { n: 3, price: 5000, label: '3 por $50' } }),
  p('miel', 'Miel de azahar', '350 g', 11200, 'despensa', 'jar', '#d99a2b', '#fff3cf', 17, '7501055306'),
  p('queso', 'Queso Oaxaca', 'por kg', 19800, 'lacteos', 'cheese', '#e9d9a6', '#fffaf0', 6.2, '2000000042', { fav: 1, kg: 1 }),
  p('aceite', 'Aceite de oliva', '750 ml', 21900, 'despensa', 'bottle', '#5d6f2a', '#f0e7b8', 9, '7501055308'),
  p('tomate', 'Jitomate saladet', 'por kg', 3290, 'frutas', 'tomato', '#cf3b32', '#5b8f3e', 31.5, '2000000043', { kg: 1 }),
  p('huevo', 'Huevo blanco', '12 piezas', 5400, 'lacteos', 'eggs', '#8a97a6', '#fbf7f0', 38, '7501055310', { fav: 1 }),
  p('choco', 'Chocolate 70 %', '80 g', 6900, 'despensa', 'bar', '#4b2c28', '#d8b26a', 42, '7501055311'),
  p('te', 'Té verde con menta', '20 sobres', 5800, 'cafe', 'box', '#3d8c74', '#e3f3e6', 15, '7501055312'),
  p('yogur', 'Yogur natural', '900 g', 5250, 'lacteos', 'cup', '#e6ebf2', '#3d62b5', 20, '7501055313'),
  p('platano', 'Plátano', 'por kg', 2490, 'frutas', 'banana', '#e8bd3a', '#8a6a1f', 22.8, '2000000044', { kg: 1 }),
  p('granola', 'Granola con nuez', '400 g', 9600, 'despensa', 'bag', '#c46f7b', '#fff0ea', 13, '7501055315'),
  p('arroz', 'Arroz grano largo', '1 kg', 3480, 'despensa', 'sack', '#e9e4d8', '#2f7e9c', 54, '7501055316'),
  p('toronja', 'Refresco de toronja', '355 ml', 1750, 'bebidas', 'can', '#e2808a', '#fff4ec', 96, '7501055317', { iva: 1 }),
  p('salsa', 'Salsa macha', '220 g', 8900, 'despensa', 'jar', '#9c2f22', '#f8e3c4', 3, '7501055318'),
  p('concha', 'Concha de vainilla', 'Pieza', 1600, 'pan', 'concha', '#e3b877', '#fbeecb', 26, '7501055319'),
  p('jabon', 'Jabón de avena', '150 g', 4200, 'hogar', 'soap', '#cdb894', '#f7f0e1', 33, '7501055320', { iva: 1 }),
  p('detergente', 'Detergente líquido', '3 L', 13900, 'hogar', 'jug', '#3a6fb8', '#f5d352', 8, '7501055321', { iva: 1 }),
  p('cafedes', 'Café descafeinado', '250 g', 11500, 'cafe', 'bag', '#33505c', '#dfe9ec', 0, '7501055322'),
  p('pilas', 'Pilas AA', '4 piezas', 8500, 'hogar', null, '#6b7280', '#fff', 19, '7501055323', { iva: 1 }),
  p('cerillos', 'Cerillos clásicos', 'Caja', 600, 'hogar', null, '#6b7280', '#fff', 60, '7501055324', { iva: 1 }),
]
export const byId = Object.fromEntries(PRODUCTS.map((x) => [x.id, x]))
export const START_CART = [{ id: 'cafe', milli: 1000 }, { id: 'leche', milli: 3000 }, { id: 'masa', milli: 1000 }, { id: 'aguacate', milli: 845 }, { id: 'agua', milli: 2000 }]

export const OPERATORS = [
  { id: 'sofia', name: 'Sofía Méndez', role: 'Cajera', hue: 'a' }, { id: 'diego', name: 'Diego Ruiz', role: 'Cajero', hue: 'b' },
  { id: 'elena', name: 'Elena Campos', role: 'Supervisora', hue: 'c' }, { id: 'marco', name: 'Marco Nava', role: 'Encargado', hue: 'd' },
]
export const CUSTOMERS = [
  { id: null, name: 'Público en general' }, { id: 'lucia', name: 'Lucía Ferrer', note: '1,240 puntos' },
  { id: 'fonda', name: 'Fonda La Higuera', note: 'Crédito disponible $3,500' }, { id: 'andres', name: 'Andrés Ibarra', note: '310 puntos' },
]

const hours = (o) => Object.entries(o).map(([h, v]) => ({ h: +h, v }))
export const ANALYTICS = {
  today: hours({ 8: 640, 9: 1180, 10: 1520, 11: 1340, 12: 2210, 13: 2860, 14: 2490, 15: 1310 }),
  before: hours({ 8: 590, 9: 990, 10: 1610, 11: 1450, 12: 1980, 13: 2420, 14: 2350, 15: 1700, 16: 1400, 17: 1900, 18: 2600, 19: 2300, 20: 1100 }),
  total: 13550, beforeSameTime: 12580, tickets: 74, ticketsBefore: 71, refunds: 146, refundCount: 2,
  pay: [['Efectivo', 7420], ['Tarjeta', 4830], ['Transferencia', 1300]],
  top: [['cafe', 12, 2268], ['masa', 19, 1482], ['queso', 6.72, 1330], ['leche', 39, 1228], ['aguacate', 12.1, 1088]],
}

export const DEVICES = [
  { id: 'printer', icon: 'Printer', name: 'Impresora de tickets', model: 'Térmica 80 mm, en red', state: 'ok', label: 'Lista', text: 'Último ticket impreso a las 15:38.', test: 'Imprimir prueba' },
  { id: 'drawer', icon: 'Inbox', name: 'Cajón de dinero', model: 'Conectado a la impresora', state: 'ok', label: 'Listo', text: 'Se abre solo al confirmar un cobro en efectivo.', test: 'Abrir cajón' },
  { id: 'scanner', icon: 'ScanBarcode', name: 'Lector de códigos', model: 'USB', state: 'ok', label: 'Listo', text: 'Última lectura: 7501055305, Agua mineral.', test: 'Probar lectura' },
  { id: 'scale', icon: 'Scale', name: 'Báscula', model: 'Puerto COM3', state: 'bad', label: 'No responde', text: 'Revisa que esté encendida y que el cable llegue a la computadora. Mientras tanto puedes escribir el peso a mano.', test: 'Volver a intentar' },
  { id: 'display', icon: 'MonitorSmartphone', name: 'Pantalla del cliente', model: 'Segundo monitor', state: 'off', label: 'Sin configurar', text: 'Muestra al cliente los productos, el total y su cambio.', test: 'Configurar' },
  { id: 'labels', icon: 'Tag', name: 'Impresora de etiquetas', model: 'Etiqueta de 50 x 25 mm', state: 'ok', label: 'Lista', text: 'Lista para imprimir precios y códigos.', test: 'Imprimir prueba' },
]

// The whole commercial surface the chosen identity has to reach. `go` exists only for screens drawn in this demo.
export const AREAS = [
  ['Vender', [['ShoppingBag', 'Venta', 'sale'], ['ReceiptText', 'Ventas y devoluciones', null, 'F10'], ['FileText', 'Cotizaciones'], ['PackageCheck', 'Apartados'], ['UtensilsCrossed', 'Mesas y cocina']]],
  ['Productos', [['Package', 'Productos e inventario', 'products'], ['BadgePercent', 'Promociones'], ['Tag', 'Etiquetas']]],
  ['Clientes', [['Users', 'Clientes'], ['Wallet', 'Crédito'], ['Star', 'Puntos']]],
  ['Caja', [['ArrowLeftRight', 'Entradas y salidas', null, 'F6'], ['Calculator', 'Corte de caja', null, 'F7'], ['ChartNoAxesColumn', 'Analítica', 'analytics']]],
  ['Configuración', [['Printer', 'Equipos', 'devices'], ['LayoutTemplate', 'Diseño del ticket'], ['UserCog', 'Cajeros y permisos'], ['Store', 'Servidor de la tienda'], ['LifeBuoy', 'Conexión y soporte']]],
]
