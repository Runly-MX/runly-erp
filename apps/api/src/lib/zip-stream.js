// Streams a ZIP (stored, no compression: photos/PDFs are already compressed) entry by entry, so memory stays at one file
// and the first bytes leave before the last file is read. Sizes/CRC go in data descriptors after each entry.
// shortcut: no ZIP64, so callers cap the total below 4 GiB and 65535 entries; add ZIP64 records if that is ever needed.
import { crc32 } from "node:zlib";

export const ZIP_MAX_ENTRIES = 65535;
export const ZIP_MAX_BYTES = 4 * 1024 ** 3 - 64 * 1024 ** 2;

function dosDateTime(date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

// entries: [{ name, open: async () => AsyncIterable<Uint8Array> }]. A failing entry is skipped and listed in a final
// "no-incluidos.txt": once bytes are sent the HTTP status cannot change anymore.
export function zipStream(entries) {
  const { time, day } = dosDateTime();
  const central = [];
  const failed = [];
  let offset = 0;

  async function* chunks() {
    const all = [...entries];
    for (let i = 0; i <= all.length; i++) {
      let entry = all[i];
      if (i === all.length) {
        if (!failed.length) break;
        const text = Buffer.from(`No se pudieron incluir estos archivos:\r\n${failed.join("\r\n")}\r\n`, "utf8");
        entry = { name: "no-incluidos.txt", open: async () => [text] };
      }
      let source;
      try {
        source = await entry.open();
      } catch {
        failed.push(entry.name);
        continue;
      }
      const name = Buffer.from(entry.name, "utf8");
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0808, 6); // data descriptor + UTF-8 names
      local.writeUInt16LE(0, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(day, 12);
      local.writeUInt16LE(name.length, 26);
      const start = offset;
      yield local;
      yield name;
      offset += 30 + name.length;
      let crc = 0;
      let size = 0;
      for await (const chunk of source) {
        const bytes = chunk instanceof Uint8Array ? chunk : Buffer.from(chunk);
        crc = crc32(bytes, crc);
        size += bytes.length;
        yield bytes;
      }
      offset += size;
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc >>> 0, 4);
      descriptor.writeUInt32LE(size, 8);
      descriptor.writeUInt32LE(size, 12);
      yield descriptor;
      offset += 16;
      central.push({ name, crc, size, start });
    }
    const cdStart = offset;
    for (const item of central) {
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(20, 6);
      header.writeUInt16LE(0x0808, 8);
      header.writeUInt16LE(0, 10);
      header.writeUInt16LE(time, 12);
      header.writeUInt16LE(day, 14);
      header.writeUInt32LE(item.crc >>> 0, 16);
      header.writeUInt32LE(item.size, 20);
      header.writeUInt32LE(item.size, 24);
      header.writeUInt16LE(item.name.length, 28);
      header.writeUInt32LE(item.start, 42);
      yield header;
      yield item.name;
      offset += 46 + item.name.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(offset - cdStart, 12);
    end.writeUInt32LE(cdStart, 16);
    yield end;
  }

  const iterator = chunks();
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await iterator.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel() {
      return iterator.return();
    },
  });
}

export function uniqueZipName(name, used) {
  const base = String(name ?? "").trim().replace(/[\\:*?"<>|]/g, "_") || "archivo";
  const count = used.get(base.toLowerCase()) ?? 0;
  used.set(base.toLowerCase(), count + 1);
  if (!count) return base;
  const slash = base.lastIndexOf("/");
  const dot = base.lastIndexOf(".");
  return dot > slash + 1 ? `${base.slice(0, dot)} (${count + 1})${base.slice(dot)}` : `${base} (${count + 1})`;
}

// Response that streams Supabase Storage objects into one ZIP, one object at a time.
export function storageZipResponse({ supabaseAdmin, files, fileName }) {
  const used = new Map();
  const entries = files.map((file) => ({
    name: uniqueZipName(file.zipName ?? file.originalName, used),
    open: async () => {
      const { data, error } = await supabaseAdmin.storage.from(file.bucket).download(file.objectKey);
      if (error || !data) throw new Error("download failed");
      return data.stream();
    },
  }));
  return new Response(zipStream(entries), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
