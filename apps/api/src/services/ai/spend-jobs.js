// Worker job for the AI budget (MirAI 2.0 Block D): operations abandoned by a crash become uncertain (their reserved
// amount stays counted), and settled Gateway operations get their real cost from the gateway's generation lookup
// (at most 3 attempts each; Vercel ingests usage asynchronously, so the first lookup may not find it yet).
import { lookupGenerationCost } from "./gateway/gateway-variants.js";

export async function runAiSpendJobs(runtime, { limit = 50 } = {}) {
  await runtime.reload();
  const abandoned = await runtime.budget.sweep({ minutes: 15 });
  let reconciled = 0;
  for (const row of await runtime.budget.toReconcile(limit)) {
    // The operation's own scope: a company's rows are priced with that company's key (the current one, if it was replaced).
    const key = await runtime.credentials.keyFor(row.gateway, row.credential_scope === "company" ? row.company_id : null);
    if (!key) continue;
    const costs = [];
    for (const id of row.generation_ids) {
      costs.push(await lookupGenerationCost(row.gateway, key, id, { env: runtime.env, fetchImpl: runtime.fetchImpl }).catch(() => null));
    }
    await runtime.budget.reconciled(row.id, costs);
    if (costs.every((c) => c != null)) reconciled += 1;
  }
  return { abandoned: Number(abandoned ?? 0), reconciled };
}
