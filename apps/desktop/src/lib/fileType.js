// One file-type rule for every attachment chip, card and preview (chat and Home):
// MIME first, the extension when the browser gives no MIME (CSV, HEIC, Markdown on Windows).
// Pure, unit-tested with node --test; the icons and colors live in components/FileTypeIcon.jsx.

const BY_EXT = {
  pdf: "pdf",
  xlsx: "sheet", xls: "sheet", csv: "sheet", ods: "sheet", tsv: "sheet",
  docx: "word", doc: "word", odt: "word", rtf: "word",
  pptx: "slides", ppt: "slides", odp: "slides", key: "slides",
  png: "image", jpg: "image", jpeg: "image", webp: "image", heic: "image", heif: "image", gif: "image", svg: "image", avif: "image",
  mp4: "video", mov: "video", webm: "video", mkv: "video",
  mp3: "audio", m4a: "audio", wav: "audio", ogg: "audio", opus: "audio", aac: "audio",
  zip: "archive", rar: "archive", "7z": "archive", tar: "archive", gz: "archive",
  txt: "text", md: "text", json: "text", xml: "text", log: "text",
};

// -> "pdf" | "sheet" | "word" | "slides" | "image" | "video" | "audio" | "archive" | "text" | "file"
export function fileTypeOf(mimeType, name) {
  const m = String(mimeType ?? "").toLowerCase();
  if (m === "application/pdf") return "pdf";
  if (m.includes("spreadsheet") || m.includes("excel") || m === "text/csv") return "sheet";
  if (m.includes("presentation") || m.includes("powerpoint")) return "slides";
  if (m.includes("word") || m.includes("opendocument.text")) return "word";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (/zip|rar|tar|7z|compressed/.test(m)) return "archive";
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(String(name ?? ""))?.[1] ?? "").toLowerCase();
  if (BY_EXT[ext]) return BY_EXT[ext];
  if (m.startsWith("text/") || m.includes("json") || m.includes("xml")) return "text";
  return "file";
}
