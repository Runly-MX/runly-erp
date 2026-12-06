import test from "node:test";
import assert from "node:assert/strict";
import { admitFiles, clipboardTable, parseTsv, pastedFiles, toCsv } from "../universal/query/attachments.js";
import { fileTypeOf } from "../fileType.js";

// A clipboardData stand-in: plain/html strings, files and items lists.
const clip = ({ text = "", html = "", files = [], items = files.map((f) => ({ kind: "file", getAsFile: () => f })) } = {}) => ({
  getData: (t) => (t === "text/plain" ? text : t === "text/html" ? html : ""),
  files,
  items: [...items, ...(text ? [{ kind: "string" }] : [])],
});
const file = (name, type, body = "x") => new File([body], name, { type });
const now = new Date(2026, 11, 6, 9, 5, 7);

test("paste: plain text is left to the browser", () => {
  assert.equal(pastedFiles(clip({ text: "hola mundo" })), null);
  assert.equal(pastedFiles(clip({ text: "linea 1\nlinea 2" })), null);
  // Indented code: tabs but rows of different width.
  assert.equal(pastedFiles(clip({ text: "if (a) {\n\treturn 1;\n}" })), null);
  // One copied cell.
  assert.equal(pastedFiles(clip({ text: "FOC123\n", html: "<table><tr><td>FOC123</td></tr></table>" })), null);
});

test("paste: files from files and items are attached once; screenshots get a readable name", () => {
  const shot = file("image.png", "image/png");
  const pdf = file("factura.pdf", "application/pdf");
  const out = pastedFiles(clip({ files: [shot, pdf] }), { now });
  assert.deepEqual(out.map((f) => f.name), ["Captura 09.05.07.png", "factura.pdf"]);
  // WebKit: only in items. A file named without extension takes the one of its MIME type.
  const only = pastedFiles(clip({ files: [], items: [{ kind: "file", getAsFile: () => file("scan", "image/jpeg") }] }), { now });
  assert.deepEqual(only.map((f) => f.name), ["scan.jpg"]);
  // Same limits as the picker and drop.
  assert.equal(admitFiles([], pastedFiles(clip({ files: [file("x.exe", "application/x-msdownload")] }))).rejected[0].reason, "Formato no admitido.");
});

test("paste: Office text with its bitmap stays text; an image with only its URL is the image", () => {
  assert.equal(pastedFiles(clip({ text: "Párrafo de Word", html: "<p>Párrafo</p>", files: [file("image.png", "image/png")] })), null);
  assert.equal(pastedFiles(clip({ text: "https://example.com/a.png", files: [file("image.png", "image/png")] }), { now })[0].name, "Captura 09.05.07.png");
});

test("paste: spreadsheet cells become a CSV attachment, never the Office bitmap", () => {
  const text = 'Nombre\tSerie\r\nSwitch, 24p\tFOC1\r\n"Linea\nlarga"\t"5"" pantalla"\r\n';
  const out = pastedFiles(clip({ text, html: "<table></table>", files: [file("image.png", "image/png")] }), { now });
  assert.equal(out.length, 1);
  assert.equal(out[0].name, "Datos pegados 09.05.07.csv");
  assert.deepEqual(parseTsv(text), [["Nombre", "Serie"], ["Switch, 24p", "FOC1"], ["Linea\nlarga", '5" pantalla']]);
  assert.equal(toCsv(parseTsv(text)), 'Nombre,Serie\r\n"Switch, 24p",FOC1\r\n"Linea\nlarga","5"" pantalla"');
  // A single column (no tabs) is tabular only with the HTML table beside it.
  assert.deepEqual(clipboardTable("A1\nA2\n", "<table><tr><td>A1</td></tr></table>"), [["A1"], ["A2"]]);
  assert.equal(clipboardTable("A1\nA2\n", ""), null);
  // HTML-only tables are read through the (inert) parser.
  assert.deepEqual(clipboardTable("", "<table>...</table>", () => [["a", "b"], ["1", "2"]]), [["a", "b"], ["1", "2"]]);
});

test("file types: MIME first, extension when the MIME is missing", () => {
  assert.equal(fileTypeOf("application/pdf"), "pdf");
  assert.equal(fileTypeOf("text/csv"), "sheet");
  assert.equal(fileTypeOf("", "datos.CSV"), "sheet");
  assert.equal(fileTypeOf("", "foto.heic"), "image");
  assert.equal(fileTypeOf("application/vnd.openxmlformats-officedocument.wordprocessingml.document"), "word");
  assert.equal(fileTypeOf("application/vnd.openxmlformats-officedocument.presentationml.presentation"), "slides");
  assert.equal(fileTypeOf("text/plain", "notas.txt"), "text");
  assert.equal(fileTypeOf("application/octet-stream", "x.bin"), "file");
});
