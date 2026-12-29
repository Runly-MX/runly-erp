// Splits a MirAI answer into runs that need real Markdown (GFM tables, headings) and runs the
// chat renderer already handles (entity chips, lists, code, WhatsApp-style emphasis). Fenced
// code is never inspected, so a table drawn inside a code block stays code.
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HEADING = /^#{1,6}\s+\S/;

// "2026-12-29 08:00" -> "29 dic 2026, 8:00". Only a date standing alone: folios, file names and links stay as written.
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const RAW_DATE = /(?<![\w/=:.#-])(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[ T]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?)?(?![\w/:-]|\.\w)/g;
export const readableDates = (line) => line.replace(RAW_DATE, (_m, y, mo, d, h, mi) =>
  `${Number(d)} ${MONTHS[Number(mo) - 1]} ${y}${h ? `, ${Number(h)}:${mi}` : ""}`);

export function splitMiraiBody(text) {
  const lines = String(text ?? "").split("\n");
  const out = [];
  const push = (kind, ls) => {
    if (!ls.length) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += "\n" + ls.join("\n");
    else out.push({ kind, text: ls.join("\n") });
  };
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { inFence = !inFence; push("rich", [line]); continue; }
    if (inFence) { push("rich", [line]); continue; }
    lines[i] = readableDates(line);
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const run = [lines[i], lines[i + 1]];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i])) run.push(readableDates(lines[i++]));
      i--;
      // Blank lines isolate the table so surrounding paragraphs are not absorbed into it.
      push("md", run);
      out[out.length - 1].text += "\n";
      continue;
    }
    if (HEADING.test(line)) { push("md", [lines[i], ""]); continue; }
    push("rich", [lines[i]]);
  }
  return out;
}
