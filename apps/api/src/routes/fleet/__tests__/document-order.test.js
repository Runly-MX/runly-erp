import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createFleetService } from "../fleet-service.js";
import { createDriverService } from "../driver-service.js";
import { reorderDocumentsSchema } from "../validators.js";

const ids = {
  company: "01900000-0000-7000-8000-000000000001",
  record: "01900000-0000-7000-8000-000000000002",
  doc: "01900000-0000-7000-8000-000000000003",
  other: "01900000-0000-7000-8000-000000000004",
};

// `respond(sql)` answers each query, inside and outside the transaction.
function mockPrisma(respond) {
  const calls = [];
  const prisma = {
    calls,
    $queryRaw: async (strings, ...values) => {
      const sql = strings.join("?");
      calls.push({ sql, values });
      return respond(sql);
    },
    $transaction: async (work) => work(prisma),
  };
  return prisma;
}
const activityBridge = { logAndPublish: async () => {} };
const items = [{ id: ids.doc, sortOrder: 0 }, { id: ids.other, sortOrder: 1 }];

describe("fleet document order and cover", () => {
  it("validates the reorder body", () => {
    assert.equal(reorderDocumentsSchema.safeParse({ items }).success, true);
    assert.equal(reorderDocumentsSchema.safeParse({ items: [] }).success, false);
    assert.equal(reorderDocumentsSchema.safeParse({ items: [{ id: "x", sortOrder: -1 }] }).success, false);
  });

  it("rejects a cover that is not an image of that vehicle", async () => {
    const prisma = mockPrisma(() => []);
    const service = createFleetService({ prisma, activityBridge });
    await assert.rejects(
      service.setVehicleDocumentCover({ companyId: ids.company, vehicleId: ids.record, docId: ids.doc }),
      { status: 404 },
    );
    assert.match(prisma.calls[0].sql, /enabled = true AND fa\."mime_type" ILIKE 'image\/%'/);
    assert.equal(prisma.calls.length, 1);
  });

  it("marks exactly one vehicle cover", async () => {
    const prisma = mockPrisma((sql) => (sql.includes("SELECT d.*") ? [{ id: ids.doc }] : []));
    const service = createFleetService({ prisma, activityBridge });
    const doc = await service.setVehicleDocumentCover({ companyId: ids.company, vehicleId: ids.record, docId: ids.doc });
    assert.equal(doc.is_cover, true);
    assert.match(prisma.calls[1].sql, /SET is_cover = \(id = \?\)/);
  });

  it("answers 404 when any reordered id is foreign", async () => {
    const service = createFleetService({ prisma: mockPrisma(() => [{ id: ids.doc }]), activityBridge });
    await assert.rejects(
      service.reorderVehicleDocuments({ companyId: ids.company, vehicleId: ids.record, items }),
      { status: 404 },
    );
  });

  it("marks the driver's profile photo as cover in the list", async () => {
    const prisma = mockPrisma((sql) => {
      if (sql.includes("SELECT photo_asset_id")) return [{ photo_asset_id: "asset-2" }];
      return [{ id: ids.doc, file_asset_id: "asset-1", sort_order: 0 }, { id: ids.other, file_asset_id: "asset-2", sort_order: 1 }];
    });
    prisma.fileAsset = { findMany: async () => [] };
    const service = createDriverService({ prisma, activityBridge });
    const { data } = await service.listDriverDocuments({ companyId: ids.company, driverId: ids.record });
    assert.deepEqual(data.map((d) => [d.isCover, d.sortOrder]), [[false, 0], [true, 1]]);
  });
});
