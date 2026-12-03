import { ENTITY_TOKEN_SOURCE, MarkdownViewer, renderRichText } from "@runly/ui";
import { splitMiraiBody } from "../lib/miraiRichBody";

// One renderer for MirAI answers in the Home thread and the side panel. Plain text keeps
// the chat renderer (entity chips included); tables and headings go through the shared,
// untrusted-mode Markdown viewer.
// Record tokens (#[type:id:Name]) become links to a registered chip, so a table cell can hold them.
function extractEntities(markdown) {
  const entities = [];
  const value = markdown.replace(new RegExp(ENTITY_TOKEN_SOURCE, "g"), (_m, entityType, recordId, name) => {
    if (entities.length >= 200) return name;
    entities.push({ entityType, recordId, name });
    return `[${name.replace(/[[\]]/g, "")}](runly-entity:${entities.length - 1})`;
  });
  return { value, entities };
}

export function MiraiRichBody({ text }) {
  const parts = splitMiraiBody(text);
  return parts.map((p, i) =>
    p.kind === "md" ? <MdPart key={i} text={p.text} /> : (
      <span key={i}>{renderRichText(p.text, { paragraphClassName: "text-left whitespace-pre-wrap wrap-anywhere" })}</span>
    ),
  );
}

function MdPart({ text }) {
  const { value, entities } = extractEntities(text);
  return <MarkdownViewer untrusted entities={entities} value={value} className="max-w-full text-sm [&_table]:text-xs" />;
}
