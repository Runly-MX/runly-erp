import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createFleetService } from "../fleet-service.js";
import { createDriverService } from "../driver-service.js";
import { createInsuranceService } from "../insurance-service.js";
import { createReportsService } from "../reports-service.js";
import { groupedCounts } from "../service-helpers.js";
import { readExportIds } from "../export-request.js";
import { buildInsights } from "../fleet-dashboard-service.js";

const COMPANY = "01900000-0000-7000-8000-000000000001";
const ID = "01900000-0000-7000-8000-000000000002";

// Records every query; a grouped query answers two statuses.
function recordingPrisma() {
  const seen = [];
  const answer = (sql, values) => {
    seen.push({ sql, values });
    const grouped = sql.includes("GROUP BY 1") || /GROUP BY \w+\.status/.test(sql);
    return Promise.resolve(grouped ? [{ value: "active", count: 3n }, { value: "expired", count: 2n }] : []);
  };
  return {
    seen,
    $queryRaw: (strings, ...values) => answer(strings.join(" ? "), values),
    $queryRawUnsafe: (sql, ...values) => answer(sql, values),
    fileAsset: { findMany: async () => [] },
  };
}

const counted = (prisma) => prisma.seen.filter((q) => q.sql.includes("AS count") && q.sql.includes("GROUP BY"));

describe("fleet list counts", () => {
  it("sums the groups and takes the filtered status as the total", () => {
    const rows = [{ value: "a", count: 3n }, { value: "b", count: 2n }];
    assert.deepEqual(groupedCounts(rows, null), { counts: { a: 3, b: 2 }, total: 5 });
    assert.equal(groupedCounts(rows, "b").total, 2);
    assert.equal(groupedCounts(rows, "z").total, 0);
  });

  for (const [name, list] of [
    ["vehicles", (prisma) => createFleetService({ prisma }).listVehicles({ companyId: COMPANY, status: "active" })],
    ["drivers", (prisma) => createDriverService({ prisma }).listDrivers({ companyId: COMPANY, licenseStatus: "active" })],
    ["policies", (prisma) => createInsuranceService({ prisma }).listPolicies({ companyId: COMPANY, status: "active" })],
    ["reports", (prisma) => createReportsService({ prisma }).listReports({ companyId: COMPANY, reportType: "repair", status: "draft" })],
  ]) {
    it(`${name}: one company-scoped grouped query gives counts and total`, async () => {
      const prisma = recordingPrisma();
      const result = await list(prisma);
      assert.deepEqual(result.counts, { active: 3, expired: 2 });
      assert.equal(counted(prisma).length, 1);
      assert.match(counted(prisma)[0].sql, /company_id =/);
    });
  }

  it("sends the selected ids to the row and count queries", async () => {
    const prisma = recordingPrisma();
    await createFleetService({ prisma }).listVehicles({ companyId: COMPANY, ids: [ID] });
    assert.equal(prisma.seen.filter((q) => q.values.some((v) => Array.isArray(v) && v[0] === ID)).length, 2);
  });

  it("only exports raise the page size cap", async () => {
    const service = createInsuranceService({ prisma: recordingPrisma() });
    const list = await service.listPolicies({ companyId: COMPANY, pageSize: 5000 });
    assert.equal(list.pagination.pageSize, 100);
    const all = await service.listPolicies({ companyId: COMPANY, pageSize: 5000, maxPageSize: 5000 });
    assert.equal(all.pagination.pageSize, 5000);
  });
});

describe("export selection", () => {
  const context = (method, body) => ({ req: { method, json: async () => body } });

  it("reads ids only from a POST and rejects bad ones", async () => {
    assert.equal(await readExportIds(context("GET")), null);
    assert.deepEqual(await readExportIds(context("POST", { ids: [ID] })), [ID]);
    for (const body of [{}, { ids: [] }, { ids: ["1 OR 1=1"] }, { ids: Array(1001).fill(ID) }]) {
      await assert.rejects(() => readExportIds(context("POST", body)), (err) => err.status === 400);
    }
  });
});

describe("summary alerts", () => {
  it("open the list filtered", () => {
    const insights = buildInsights({
      totals: { maintenance: 5 },
      maintenanceDue: [],
      recurrentFailures: [],
      costTrend: { recent: 0, baseline: 0 },
      insurance: { expired: 2, expiringSoon: 0, uncovered: 0, upcoming: [] },
      licenses: { expired: 0, expiringSoon: 0, upcoming: [] },
      assignment: { vehiclesWithoutDriver: 0, driversWithoutVehicle: 0 },
    });
    assert.deepEqual(insights.map((i) => i.href), [
      "/app/m/runly.fleet/vehicles?insurance_status=expired",
      "/app/m/runly.fleet/vehicles?status=maintenance",
    ]);
  });
});
