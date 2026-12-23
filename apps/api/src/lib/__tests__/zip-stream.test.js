import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { storageZipResponse, uniqueZipName } from "../zip-stream.js";

const objects = { a: "hola", b: "ñandú ".repeat(5000) };
const supabaseAdmin = {
  storage: {
    from: () => ({
      download: async (key) => (objects[key] ? { data: new Blob([objects[key]]) } : { error: new Error("missing") }),
    }),
  },
};

test("streams a valid ZIP, dedupes names and lists failed entries", async () => {
  const response = storageZipResponse({
    supabaseAdmin,
    fileName: "fotos.zip",
    files: [
      { bucket: "x", objectKey: "a", originalName: "foto.heic" },
      { bucket: "x", objectKey: "b", originalName: "foto.heic" },
      { bucket: "x", objectKey: "missing", zipName: "sub/perdida.jpg" },
    ],
  });
  assert.equal(response.headers.get("content-type"), "application/zip");
  const zip = await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()), { checkCRC32: true });
  assert.deepEqual(Object.keys(zip.files).sort(), ["foto (2).heic", "foto.heic", "no-incluidos.txt"]);
  assert.equal(await zip.file("foto (2).heic").async("string"), objects.b);
  assert.match(await zip.file("no-incluidos.txt").async("string"), /sub\/perdida\.jpg/);
});

test("uniqueZipName keeps folder paths and extensions", () => {
  const used = new Map();
  assert.equal(uniqueZipName("a/b.jpg", used), "a/b.jpg");
  assert.equal(uniqueZipName("a/B.jpg", used), "a/B (2).jpg");
  assert.equal(uniqueZipName("a.dir/sin", used), "a.dir/sin");
  assert.equal(uniqueZipName("a.dir/sin", used), "a.dir/sin (2)");
});
