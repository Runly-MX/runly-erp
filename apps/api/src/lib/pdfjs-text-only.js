// pdfjs-dist for TEXT extraction inside a worker thread. On import (Node) pdfjs loads the optional native @napi-rs/canvas, an
// addon that is only needed to render pages. Its teardown when a worker thread exits intermittently crashes the whole
// process on Windows (0xC0000005, no JavaScript error, no log line) and it leaks native memory (about 16 MB per read).
// Every worker that only reads text must import pdfjs through this function: it blocks the addon (and stubs the three
// globals pdfjs wants to polyfill) just for the duration of the import.
// Reproduction and measurements: docs/ai-context/api-stability-pdf-workers.md.
export async function loadPdfjsTextOnly() {
  const realGetBuiltinModule = process.getBuiltinModule;
  const realLog = console.log;
  const realWarn = console.warn;
  process.getBuiltinModule = (name) => {
    if (name === 'module' || name === 'node:module') throw new Error('blocked');
    return realGetBuiltinModule.call(process, name);
  };
  console.log = () => {};
  console.warn = () => {};
  for (const name of ['DOMMatrix', 'ImageData', 'Path2D']) globalThis[name] ??= class {};
  try { return await import('pdfjs-dist/legacy/build/pdf.mjs'); }
  finally { process.getBuiltinModule = realGetBuiltinModule; console.log = realLog; console.warn = realWarn; }
}
