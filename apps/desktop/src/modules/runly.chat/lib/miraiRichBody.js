// Splits a MirAI answer into runs that need real Markdown (GFM tables, headings) and runs the
// chat renderer already handles (entity chips, lists, code, WhatsApp-style emphasis). Fenced
// code is never inspected, so a table drawn inside a code block stays code.
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HEADING = /^#{1,6}\s+\S/;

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
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const run = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i])) run.push(lines[i++]);
      i--;
      // Blank lines isolate the table so surrounding paragraphs are not absorbed into it.
      push("md", run);
      out[out.length - 1].text += "\n";
      continue;
    }
    if (HEADING.test(line)) { push("md", [line, ""]); continue; }
    push("rich", [line]);
  }
  return out;
}
