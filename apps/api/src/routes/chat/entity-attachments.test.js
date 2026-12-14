import test from "node:test";
import assert from "node:assert/strict";
import { createEntityAttachments } from "./entity-attachments.js";

const ITEM = "11111111-1111-4111-8111-111111111111";
const row = (id, mimeType = "image/jpeg") => ({ id, originalName: `${id}.x`, mimeType, sizeBytes: 1, contentRevision: 1, createdAt: new Date() });

// Fake prisma: $queryRaw answers by SQL text (join, native, links); fileAsset.findMany applies the visibility filter.
function build({ join = [], native = [], links = [], visible }) {
  let where;
  const prisma = {
    $queryRaw: async (q) => {
      const sql = q.strings.join("?");
      if (sql.includes("inv_item_file") || sql.includes("purchase_file")) return join.map((id) => ({ id }));
      if (sql.includes("record_link")) return links;
      return native.map((id) => ({ id }));
    },
    fileAsset: { findMany: async (args) => { where = args.where; return args.where.id.in.filter((id) => visible.includes(id)).map((id) => row(id, id.startsWith("pdf") ? "application/pdf" : "image/jpeg")); } },
  };
  const visibility = { listWhere: async () => ({ OR: [] }) };
  return { svc: createEntityAttachments({ prisma, visibility }), seen: () => where };
}
const args = { companyId: ITEM, profileId: ITEM, admin: false, permissions: new Set(), entityType: "inventory_item", recordId: ITEM };

test("dedupes a file reached by several relations and keeps join order first", async () => {
  const { svc } = build({ join: ["a", "pdf1"], native: ["pdf1", "b"], links: [{ id: "a", permission: null }], visible: ["a", "pdf1", "b"] });
  const out = await svc.list(args);
  assert.deepEqual(out.map((f) => f.id), ["a", "pdf1", "b"]);
  assert.equal(out[1].isImage, false);
});

test("drops files the reader cannot open and links needing a missing permission", async () => {
  const { svc } = build({ join: ["a", "secret"], links: [{ id: "linked", permission: "x.read" }], visible: ["a", "linked"] });
  assert.deepEqual((await svc.list(args)).map((f) => f.id), ["a"]);
});

test("unsupported type or bad id returns nothing without querying", async () => {
  const { svc } = build({ visible: [] });
  assert.deepEqual(await svc.list({ ...args, entityType: "task" }), []);
  assert.deepEqual(await svc.list({ ...args, recordId: "x" }), []);
});

test("purchase orders use the explicit purchase file join and never the OCR/native lookup", async () => {
  const { svc } = build({ join: ["pdf-oc", "restricted"], native: ["ocr-only"], visible: ["pdf-oc", "ocr-only"] });
  const out = await svc.list({ ...args, entityType: "purchase_order" });
  assert.deepEqual(out.map((f) => f.id), ["pdf-oc"]);
});
