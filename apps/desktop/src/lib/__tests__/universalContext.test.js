import { test } from "node:test";
import assert from "node:assert/strict";
import { matchKind, mergeContentResults, unreadItems, withPeopleActions } from "../universal/contextResults.js";

const fileRow = (id, title) => ({ key: `record:files:${id}`, kind: "record", title, target: `/app/m/runly.files/files/${id}` });
const hit = (id, source, extra = {}) => ({ id, originalName: `${id}.pdf`, contentMatch: { source, page: 3, reference: "Página 3", snippet: "contrato de renta vence en marzo", terms: ["renta"], approximate: false, ...extra } });

test("match kinds: name, content and OCR are told apart", () => {
  assert.equal(matchKind(null).badge, "Nombre");
  assert.equal(matchKind(hit("a", "text").contentMatch).badge, "Contenido · p. 3");
  assert.equal(matchKind(hit("a", "ocr").contentMatch).badge, "OCR · p. 3");
  assert.match(matchKind(hit("a", "ocr").contentMatch).label, /Página 3/);
  assert.match(matchKind(hit("a", "ocr", { approximate: true }).contentMatch).label, /aproximada/);
});

test("content hits are deduped against the regular file results", () => {
  const sections = [{ id: "search:files", title: "Archivos", items: [fileRow("a", "a.pdf")] }, { id: "modules", title: "Módulos", items: [] }];
  const out = mergeContentResults(sections, [hit("a", "ocr"), hit("b", "text"), { id: "c", contentMatch: null }]);
  const files = out.find((s) => s.id === "search:files");
  assert.equal(files.items.length, 1);
  assert.equal(files.items[0].badge, "Nombre + OCR · p. 3");
  const content = out.find((s) => s.id === "content");
  assert.deepEqual(content.items.map((i) => i.key), ["content:b"]);
  assert.equal(out.indexOf(content), 1, "right after the file results");
  assert.equal(content.items[0].target, "/app/m/runly.files/files/b");
});

test("no content hits leaves the sections untouched", () => {
  const sections = [{ id: "modules", items: [] }];
  assert.equal(mergeContentResults(sections, []), sections);
  assert.equal(mergeContentResults(sections, null), sections);
});

test("unread: only unread, unmuted, non-MirAI conversations, newest first", () => {
  const items = unreadItems([
    { id: "1", unread_count: 2, last_message_at: "2026-12-01", title: "Ventas", type: "channel" },
    { id: "2", unread_count: 0, title: "Leída" },
    { id: "3", unread_count: 5, is_muted: true, title: "Silenciada" },
    { id: "4", unread_count: 1, last_message_at: "2026-12-02", type: "direct", title: "Ana" },
    { id: "5", unread_count: 3, type: "mirai", title: "MirAI" },
  ]);
  assert.deepEqual(items.map((i) => i.key), ["unread:4", "unread:1"]);
  assert.equal(items[1].badge, "2");
  assert.equal(items[0].target, "/app/m/runly.chat/chat/inbox/4");
});

test("people: an explicit message row after each user, only with Chat", () => {
  const sections = [{ id: "search:users", items: [{ key: "record:users:u1", kind: "record", title: "Ana", subtitle: "ana@example.com" }] }];
  const out = withPeopleActions(sections, { chatAvailable: true });
  assert.deepEqual(out[0].items.map((i) => i.key), ["record:users:u1", "message:u1"]);
  assert.deepEqual(out[0].items[1].action, { type: "message-user", moduleKey: "runly.chat", userId: "u1" });
  assert.match(out[0].items[0].subtitle, /^Ver perfil/);
  assert.equal(withPeopleActions(sections, { chatAvailable: false }), sections);
});

test("a content hit owned by exactly one record opens that record; several owners open the file", () => {
  const hit = (owners) => ({ id: "f1", originalName: "IMG.jpg", owners, contentMatch: { source: "ocr", snippet: "6136056931414308", terms: ["6136056931414308"] } });
  const target = (owners) => mergeContentResults([], [hit(owners)])[0].items[0].target;
  assert.equal(target([{ path: "/app/m/runly.inventory/inventory/i1" }]), "/app/m/runly.inventory/inventory/i1");
  assert.equal(target([{ path: "/a" }, { path: "/b" }]), "/app/m/runly.files/files/f1");
  assert.equal(target(undefined), "/app/m/runly.files/files/f1");
});
