import { PDFDocument, StandardFonts } from 'pdf-lib';

// Synthetic ground truth, never a copy of a customer document or identifier.
export async function makeIntelligenceCorpus({ renderImages = false, multiLabel = false } = {}) {
  const items = Array.from({ length: 165 }, (_, i) => ({ serial: `${String(i + 1).padStart(6, '0')}-DEMO`, model: i < 160 ? 'DEMO55' : 'DEMO75', inches: i < 160 ? '55' : '75' }));
  const document = await PDFDocument.create(), font = await document.embedFont(StandardFonts.Helvetica);
  for (let start = 0; start < items.length; start += 40) {
    const page = document.addPage([612, 792]);
    page.drawText('serial|model|inches', { font, size: 12, x: 40, y: 750 });
    for (const [i, row] of items.slice(start, start + 40).entries()) page.drawText(`${row.serial}|${row.model}|${row.inches}`, { font, size: 12, x: 40, y: 730 - i * 17 });
  }
  const pdf = Buffer.from(await document.save());
  const csv = Buffer.from(`serial,model,inches\r\n${items.map(r => `${r.serial},${r.model},${r.inches}`).join('\r\n')}`, 'utf8');
  const photos = [];
  for (let i = 0; i < 150; i++) photos.push({ name: `photo-${i + 1}.png`, text: items[i].serial, model: items[i].model, state: 'done', expectedIndex: i });
  for (let i = 150; i < 155; i++) photos.push({ name: `candidate-${i + 1}.png`, text: items[i].serial.replace(/O$/, '0'), model: items[i].model, state: 'done', expectedIndex: i, classification: 'confusable-source-not-confirmed-ocr-error' });
  if (multiLabel) { photos[0].serials = [items[0].serial, items[1].serial]; photos[1].serials = [items[1].serial, items[2].serial]; }
  for (let i = 160; i < 165; i++) photos.push({ name: `pending-${i + 1}.png`, text: items[i].serial, model: items[i].model, state: 'pending', expectedIndex: i });
  for (let i = 0; i < 20; i++) photos.push({ ...photos[i], name: `duplicate-${i + 1}.png`, duplicateOf: i });
  for (let i = 0; i < 120; i++) photos.push({ name: `other-${i + 1}.png`, text: `EXTRA-${String(i + 1).padStart(6, '0')}`, model: 'OTHER', state: i < 110 ? 'done' : i < 115 ? 'failed' : 'unsupported' });
  if (renderImages) {
    const { default: sharp } = await import('sharp');
    for (const photo of photos) {
      if (photo.duplicateOf !== undefined) { photo.bytes = photos[photo.duplicateOf].bytes; continue; }
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="250"><rect width="100%" height="100%" fill="white"/><g fill="black" font-family="sans-serif" font-size="54"><text x="30" y="80">SERIAL ${photo.text}</text><text x="30" y="170">MODEL ${photo.model}</text></g></svg>`;
      const multi = photo.serials ? `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="350"><rect width="100%" height="100%" fill="white"/><g fill="black" font-family="sans-serif" font-size="54">${photo.serials.map((serial,n)=>`<text x="30" y="${80+n*90}">SERIAL ${serial}</text>`).join('')}<text x="30" y="270">MODEL ${photo.model}</text></g></svg>` : svg;
      photo.bytes = await sharp(Buffer.from(multi)).png().toBuffer();
    }
  }
  return { items, pdf, csv, photos, truth: { expected: 165, screens55: 160, screens75: 5, exact: 150, candidates: 5, absentFromProcessed: 10, pendingExpected: 5,
    photographs: 300, duplicatePhotographs: 20, pending: 5, failed: 5, unsupported: 5 } };
}
