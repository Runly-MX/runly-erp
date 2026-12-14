// runly.inventory: deep multi-source search (own columns, assignments, comments,
// purchases, custody, files, custom fields) via inventory-search-service.
import { Prisma } from "@prisma/client";
import { createInventorySearch } from "../inventory-search-service.js";
import { createInventoryAccess } from "../inventory-access.js";
import { scopeSql } from "../inventory-scope.js";
import { tokenizeSearch, normalizeSearchText, escapeLike, identifierQuery } from "../../lib/search-tokens.js";
import { defineProvider, joinParts, fullName, safeTitle, enc } from "./helpers.js";

// Same ceiling as the inventory list: ranking happens in SQL over every candidate, never after an arbitrary cut.
const MAX_IDS = 5000;
// [column, label when it contains the text, label when it equals it]. Short on purpose: the line is truncated on a phone.
const IDENTIFIERS = [
  ["serial_number", "Serie", "Serie exacta"], ["asset_tag", "Activo", "Activo exacto"], ["folio", "Folio", "Folio exacto"],
  ["part_number", "N.º de parte", "N.º de parte exacto"], ["invoice_number", "Factura", "Factura exacta"],
];
const norm = (value) => normalizeSearchText(value ?? "");

// Which own field holds what the person typed (the whole text), so the row can say why it matched.
export function matchedField(row, typed) {
  const text = norm(typed);
  if (!text) return null;
  for (const [column, , exactLabel] of IDENTIFIERS) if (norm(row[column]) === text) return exactLabel;
  for (const [column, label] of IDENTIFIERS) if (norm(row[column]).includes(text)) return label;
  for (const [column, label] of [["model", "Modelo"], ["brand_name", "Marca"], ["location_name", "Ubicación"], ["name", "Nombre"]]) if (norm(row[column]).includes(text)) return label;
  return null;
}

export const inventoryProvider = defineProvider({
  source: "inventory",
  moduleKey: "runly.inventory",
  label: "Inventario",
  permission: "inventory.item.read",
  icon: "Boxes",
  target: (id) => `/app/m/runly.inventory/inventory/${id}`,
  seeAllTarget: (q) => `/app/m/runly.inventory/inventory?search=${enc(q)}`,
  async search({ prisma, companyId, actorId, q, limit, inventoryAccess = createInventoryAccess({ prisma }) }) {
    const tokens = tokenizeSearch(q);
    if (!tokens.length) return { items: [], total: 0 };
    // Area scoping: null = unrestricted. Fails closed (the provider is dropped) without a resolvable actor.
    const scope = await inventoryAccess.scopeFor({ companyId, actorId });
    const found = await createInventorySearch({ prisma }).searchItemIds(companyId, q, { limit: MAX_IDS });
    if (!found.length) return { items: [], total: 0 };
    const ids = !scope.all
      ? (await prisma.$queryRaw(Prisma.sql`SELECT id FROM inv_item WHERE company_id = ${companyId}::uuid AND id = ANY(${found}::uuid[]) AND ${scopeSql(scope)}`)).map((row) => row.id)
      : found;
    if (!ids.length) return { items: [], total: 0 };
    // Identifier tiers use what the person typed minus a "S/N:" style label; every other word still matches as before.
    const typed = identifierQuery(q) || q.trim();
    const exact = normalizeSearchText(typed);
    const idCols = IDENTIFIERS.map(([column]) => Prisma.raw(`atlas_unaccent(lower(coalesce(i.${column}, '')))`));
    const anyId = (build) => Prisma.join(idCols.map(build), " OR ");
    const rows = await prisma.$queryRaw(Prisma.sql`
      SELECT i.id, i.name, i.serial_number, i.asset_tag, i.folio, i.part_number, i.invoice_number, i.model, br.name AS brand_name, e.first_name, e.last_name, l.name AS location_name
      FROM inv_item i LEFT JOIN hr_employee e ON e.id = i.assigned_to_id LEFT JOIN inv_location l ON l.id = i.location_id AND l.company_id = i.company_id
        LEFT JOIN inv_brand br ON br.id = i.brand_id
      WHERE i.company_id = ${companyId}::uuid AND i.enabled = true AND i.id = ANY(${ids}::uuid[])
      ORDER BY
        CASE WHEN ${anyId((c) => Prisma.sql`${c} = ${exact}`)} THEN 0
          -- A partial identifier ("termina en 52NT"): starts or ends with it, then anywhere inside, before plain mentions in notes.
          WHEN ${anyId((c) => Prisma.sql`${c} LIKE ${`${escapeLike(exact)}%`} OR ${c} LIKE ${`%${escapeLike(exact)}`}`)} THEN 1
          WHEN ${anyId((c) => Prisma.sql`${c} LIKE ${`%${escapeLike(exact)}%`}`)} THEN 2
          ELSE 3 END,
        i.name ASC
      LIMIT ${Number(limit) || 5}`);
    const items = rows.map((r) => {
      const own = normalizeSearchText([r.name, r.serial_number, r.asset_tag, r.folio, r.part_number, r.invoice_number, r.model, r.brand_name, r.location_name, r.first_name, r.last_name].join(" "));
      const outside = tokens.some((t) => !own.includes(t));
      const assignee = fullName(r.first_name, r.last_name);
      const field = matchedField(r, typed);
      return {
        id: r.id,
        title: safeTitle("Equipo sin nombre", r.name, r.serial_number, r.asset_tag),
        subtitle: joinParts([r.serial_number && `Serie ${r.serial_number}`, r.location_name && `En ${r.location_name}`, assignee && `Asignado a ${assignee}`]),
        // Número de activo, shown as a badge on the result row.
        ...(r.asset_tag ? { badge: `# ${r.asset_tag}`, badgeLabel: "Número de activo" } : {}),
        icon: "Boxes",
        ...(field ? { matchedIn: field } : outside ? { matchedIn: "Notas, compras o archivos" } : {}),
      };
    });
    return { items, total: ids.length };
  },
});
