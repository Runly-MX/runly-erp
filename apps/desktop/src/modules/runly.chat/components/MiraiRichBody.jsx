import { MarkdownViewer, renderRichText } from "@runly/ui";
import { splitMiraiBody } from "../lib/miraiRichBody";

// One renderer for MirAI answers in the Home thread and the side panel. Plain text keeps
// the chat renderer (entity chips included); tables and headings go through the shared,
// untrusted-mode Markdown viewer.
export function MiraiRichBody({ text }) {
  const parts = splitMiraiBody(text);
  return parts.map((p, i) =>
    p.kind === "md" ? (
      <MarkdownViewer key={i} untrusted value={p.text} className="max-w-full text-sm [&_table]:text-xs" />
    ) : (
      <span key={i}>{renderRichText(p.text, { paragraphClassName: "text-left whitespace-pre-wrap wrap-anywhere" })}</span>
    ),
  );
}
