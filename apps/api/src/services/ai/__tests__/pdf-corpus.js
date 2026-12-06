// Reproducible synthetic PDF corpus for the extraction tests (U4a). Everything is generated with pdfkit/sharp from
// fixed text, so nothing binary is stored in the repository. Fragments are drawn at absolute positions in an order
// that is NOT reading order (like many real producers), which is exactly what the old join(' ') could not survive.
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const FONT = fileURLToPath(new URL('../../../../../desktop/public/studio-fonts/bitter.ttf', import.meta.url));

function build(draw) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, autoFirstPage: false, compress: false });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    draw(doc);
    doc.end();
  });
}

export const LEFT = Array.from({ length: 14 }, (_, i) => `Izquierda ${i + 1} el inventario se revisa cada mes`);
export const RIGHT = Array.from({ length: 14 }, (_, i) => `Derecha ${i + 1} los activos se asignan por area`);
export const TABLE = [['Activo', 'Serie', 'Area', 'Estado'], ...Array.from({ length: 5 }, (_, i) => [`Laptop ${i + 1}`, `SN00${i}77`, `Sistemas`, i % 2 ? 'Activo' : 'Baja'])];

export const digital = () => build((doc) => {
  doc.addPage();
  doc.fontSize(16).text('Informe de inventario', 50, 60);
  doc.fontSize(11).text('El numero de serie 00123456 se conserva con sus ceros iniciales.', 50, 100);
  doc.text('Segunda linea del parrafo con datos.', 50, 118);
});

export const twoColumns = () => build((doc) => {
  doc.addPage();
  doc.fontSize(16).text('Politica de activos', 50, 50);
  doc.fontSize(10);
  // Interleaved in the content stream: left line i, right line i, ...
  LEFT.forEach((line, i) => { doc.text(line, 50, 100 + i * 16, { lineBreak: false }); doc.text(RIGHT[i], 310, 100 + i * 16, { lineBreak: false }); });
});

export const table = () => build((doc) => {
  doc.addPage();
  doc.fontSize(12).text('Relacion de equipos', 50, 50);
  doc.fontSize(10);
  // Column by column (not row by row): a reader that trusts stream order scrambles the rows.
  for (let c = 0; c < 4; c += 1) TABLE.forEach((row, r) => doc.text(row[c], 50 + c * 120, 100 + r * 20, { lineBreak: false }));
});

export const rotated = () => build((doc) => {
  doc.addPage();
  doc.fontSize(11).text('Texto horizontal normal de la pagina', 50, 60);
  doc.save().rotate(90, { origin: [300, 400] }).fontSize(11).text('Marca lateral girada confidencial', 300, 400, { lineBreak: false }).restore();
});

async function scanPng(text) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754"><rect width="100%" height="100%" fill="white"/><text x="100" y="200" font-size="56" font-family="sans-serif">${text}</text></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export const scanned = async () => {
  const img = await scanPng('Acta escaneada 0045');
  return build((doc) => { doc.addPage(); doc.image(img, 0, 0, { width: 595 }); });
};

export const mixed = async () => {
  const img = await scanPng('Pagina escaneada');
  return build((doc) => {
    doc.addPage(); doc.fontSize(12).text('Pagina uno con texto digital suficiente para extraerse sin OCR.', 50, 60);
    doc.addPage(); doc.image(img, 0, 0, { width: 595 });
  });
};

export const specialFont = () => build((doc) => {
  doc.registerFont('Bitter', FONT);
  doc.addPage(); doc.font('Bitter').fontSize(14).text('Acta numero 00123 Ñandú — año 2026 «prueba»', 50, 60);
});

export const longDocument = (pages = 25) => build((doc) => {
  for (let n = 1; n <= pages; n += 1) { doc.addPage(); doc.fontSize(12).text(`Contenido de la pagina ${n} con texto suficiente para contarse`, 50, 60); }
});
