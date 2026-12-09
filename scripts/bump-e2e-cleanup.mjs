#!/usr/bin/env node
// Selective cleanup of Runly Bump test data left by the F04/F05 E2E runs (F05 spec §10). Only touches games data of
// ONE company, and refuses any company whose name does not contain "E2E": match results, the company's games
// settings, "games" notifications and the per-person leaderboard opt-in for that company. Users, memberships and
// every other table stay as they are. Dry run by default; --apply deletes.
//   node --env-file=.env scripts/bump-e2e-cleanup.mjs --company <uuid> [--apply]
import { createRequire } from "node:module";
import { optInKey } from "../apps/api/src/games/stats.js";

const req = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { PrismaClient } = req("@prisma/client"), { PrismaPg } = req("@prisma/adapter-pg");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const args = process.argv.slice(2);
const companyId = args[args.indexOf("--company") + 1];
const apply = args.includes("--apply");

async function main() {
  if (!args.includes("--company") || !/^[0-9a-f-]{36}$/i.test(companyId ?? "")) throw new Error("Uso: --company <uuid> [--apply]");
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
  if (!company) throw new Error("La empresa no existe.");
  if (!/E2E/.test(company.name)) throw new Error(`"${company.name}" no es una empresa de pruebas E2E: no se toca.`);

  const scopes = {
    "game_match_result": { model: prisma.gameMatchResult, where: { companyId } },
    "game_company_settings": { model: prisma.gameCompanySettings, where: { companyId } },
    "notification (games)": { model: prisma.notification, where: { companyId, sourceType: "games" } },
    "user_preference (opt-in)": { model: prisma.userPreference, where: { key: optInKey(companyId) } },
  };
  console.log(`Runly Bump E2E cleanup: ${company.name} (${apply ? "APLICAR" : "simulación"})`);
  for (const [name, s] of Object.entries(scopes)) console.log(`  ${name}: ${await s.model.count({ where: s.where })}`);
  if (!apply) { console.log("Nada se borró. Repite con --apply para borrar."); return; }
  await prisma.$transaction(Object.values(scopes).map((s) => s.model.deleteMany({ where: s.where })));
  console.log("Borrado.");
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
