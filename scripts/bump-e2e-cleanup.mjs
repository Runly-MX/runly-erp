#!/usr/bin/env node
// Selective cleanup of Runly Bump test data left by the E2E runs (F05 spec §10, F06-P). Only touches games data of ONE
// company whose name contains "E2E", and inside it only records attributable to the listed test users, record by record:
//   - match results whose every human participant is a test user (bots allowed);
//   - "games" invitation notifications sent to a test user by a test user (title names the sender);
//   - the leaderboard opt-in preference of a test user for that company.
// The company's games settings row is company-wide configuration: never deleted. Users, memberships, permissions and
// every other table stay as they are. Dry run by default; --apply deletes. The ids of the affected records go to a
// git-ignored file under .e2e/ (never printed); the console shows counts only.
//   node --env-file=.env scripts/bump-e2e-cleanup.mjs --company <uuid> [--users <json>] [--apply]
// Test users: E2E_USER_EMAIL plus the identifiers in --users (default .e2e/bump-f04-users.json, { users: [{ identifier }] }).
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { optInKey } from "../apps/api/src/games/stats.js";
import { attributable } from "./lib/bump-e2e-attribution.mjs";
import { toLocalIso } from "../packages/core/src/time.js";

const req = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { PrismaClient } = req("@prisma/client"), { PrismaPg } = req("@prisma/adapter-pg");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const companyId = opt("--company");
const usersFile = opt("--users", ".e2e/bump-f04-users.json");
const apply = args.includes("--apply");

async function main() {
  if (!/^[0-9a-f-]{36}$/i.test(companyId ?? "")) throw new Error("Uso: --company <uuid> [--users <json>] [--apply]");
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
  if (!company) throw new Error("La empresa no existe.");
  if (!/E2E/.test(company.name)) throw new Error(`"${company.name}" no es una empresa de pruebas E2E: no se toca.`);

  const identifiers = [process.env.E2E_USER_EMAIL, ...(existsSync(usersFile) ? JSON.parse(readFileSync(usersFile, "utf8")).users.map((u) => u.identifier) : [])].filter(Boolean);
  const users = await prisma.userProfile.findMany({ where: { email: { in: identifiers }, isBot: false }, select: { id: true, displayName: true } });
  const members = await prisma.membership.count({ where: { companyId, userId: { in: users.map((u) => u.id) } } });
  if (!users.length || members !== users.length) throw new Error("Los usuarios de prueba no coinciden con miembros de la empresa: no se toca.");
  const testIds = new Set(users.map((u) => u.id)), testNames = new Set(users.map((u) => u.displayName));

  const all = {
    results: await prisma.gameMatchResult.findMany({ where: { companyId }, select: { id: true, participants: true } }),
    notifications: await prisma.notification.findMany({ where: { companyId, sourceType: "games" }, select: { id: true, userId: true, eventType: true, title: true } }),
    prefs: await prisma.userPreference.findMany({ where: { key: optInKey(companyId) }, select: { id: true, userId: true } }),
  };
  const settings = await prisma.gameCompanySettings.count({ where: { companyId } });
  const hit = attributable(all, testIds, testNames);
  console.log(`Runly Bump E2E cleanup: ${company.name} (${apply ? "APLICAR" : "simulación"}), ${users.length} usuarios de prueba`);
  for (const k of Object.keys(all)) console.log(`  ${k}: ${hit[k].length} de prueba de ${all[k].length} (se conservan ${all[k].length - hit[k].length})`);
  console.log(`  game_company_settings: ${settings} (configuración de empresa, se conserva)`);

  mkdirSync(".e2e", { recursive: true });
  const log = `.e2e/bump-e2e-cleanup-${toLocalIso()}${apply ? "" : "-dry"}.json`;
  writeFileSync(log, JSON.stringify({ when: new Date().toISOString(), apply, companyId, ids: Object.fromEntries(Object.entries(hit).map(([k, v]) => [k, v.map((r) => r.id)])) }, null, 2));
  console.log(`  ids: ${log}`);
  if (!apply) { console.log("Nada se borró. Repite con --apply para borrar."); return; }
  await prisma.$transaction([
    prisma.gameMatchResult.deleteMany({ where: { companyId, id: { in: hit.results.map((r) => r.id) } } }),
    prisma.notification.deleteMany({ where: { companyId, sourceType: "games", id: { in: hit.notifications.map((r) => r.id) } } }),
    prisma.userPreference.deleteMany({ where: { key: optInKey(companyId), id: { in: hit.prefs.map((r) => r.id) } } }),
  ]);
  console.log("Borrado.");
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
