import { extractDocument } from './extract-document.js';
process.once('message', async data => {
  let response;
  try { response = { result: await extractDocument(Buffer.from(data.bytes), data.options) }; }
  catch (error) { response = { error: { message: 'No se pudo analizar el formato o excede sus límites.', code: error.code ?? 'extraction_failed', status: error.status ?? 422 } }; }
  process.send(response, () => process.exit(0));
});
