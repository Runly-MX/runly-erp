import { inflateRawSync } from 'node:zlib';

// Inspect the central directory BEFORE any entry is inflated. No extraction to
// disk; nested archives, links, encryption and ambiguous paths fail closed.
export function inspectZip(buffer) {
  const fail = () => { throw Object.assign(new Error('Archivo ZIP no seguro o excesivo.'), { status: 422, code: 'unsafe_archive' }); };
  if (buffer.length > 10 * 1024 * 1024) fail();
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  }
  if (end < 0 || buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6)) fail();
  const count = buffer.readUInt16LE(end + 10), size = buffer.readUInt32LE(end + 12), offset = buffer.readUInt32LE(end + 16);
  if (!count || count > 512 || count !== buffer.readUInt16LE(end + 8) || offset + size !== end) fail();
  const entries = [], names = new Set();
  let at = offset, total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== 0x02014b50) fail();
    const flags = buffer.readUInt16LE(at + 8), method = buffer.readUInt16LE(at + 10);
    const packed = buffer.readUInt32LE(at + 20), unpacked = buffer.readUInt32LE(at + 24);
    const len = buffer.readUInt16LE(at + 28), extra = buffer.readUInt16LE(at + 30), comment = buffer.readUInt16LE(at + 32);
    const mode = buffer.readUInt32LE(at + 38) >>> 16, local = buffer.readUInt32LE(at + 42);
    if (at + 46 + len + extra + comment > end || !len || len > 512 || flags & 1 || ![0, 8].includes(method)
      || (mode & 0xf000) === 0xa000 || unpacked > 16 * 1024 * 1024 || unpacked > Math.max(1, packed) * 200 || local + 30 > offset) fail();
    const name = buffer.subarray(at + 46, at + 46 + len).toString('utf8');
    if (/^[\/]|[\\\x00-\x1f\x7f\ufffd:]|(?:^|\/)\.\.(?:\/|$)|(?:^|\/)\.(?:\/|$)/.test(name)
      || names.has(name.toLowerCase()) || /\.(zip|rar|7z|xlsm|docm|pptm)$/i.test(name)) fail();
    if (buffer.readUInt32LE(local) !== 0x04034b50 || buffer.readUInt16LE(local + 6) !== flags || buffer.readUInt16LE(local + 8) !== method) fail();
    const localLen = buffer.readUInt16LE(local + 26), localExtra = buffer.readUInt16LE(local + 28);
    if (buffer.subarray(local + 30, local + 30 + localLen).toString('utf8') !== name || local + 30 + localLen + localExtra + packed > offset) fail();
    if (/vbaProject|activeX/i.test(name)) fail();
    names.add(name.toLowerCase()); total += unpacked;
    if (total > 64 * 1024 * 1024) fail();
    entries.push({ name, size: unpacked, method, packed, dataOffset: local + 30 + localLen + localExtra });
    at += 46 + len + extra + comment;
  }
  if (at !== end) fail();
  // Declared lengths are untrusted too. Verify each payload with a hard inflate
  // bound before JSZip/ExcelJS can allocate based on its actual expansion.
  for (const entry of entries) {
    const packed = buffer.subarray(entry.dataOffset, entry.dataOffset + entry.packed);
    let expanded;
    try { expanded = entry.method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(1, entry.size + 1) }); }
    catch { fail(); }
    if (expanded.length !== entry.size) fail();
  }
  return { entries, expandedBytes: total };
}
