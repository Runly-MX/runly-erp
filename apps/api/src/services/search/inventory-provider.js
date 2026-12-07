// runly.inventory: deep multi-source search (own columns, assignments, comments,
// purchases, custody, files, custom fields) via inventory-search-service.
import { Prisma } from "@prisma/client";
import { createInventorySearch } from "../inventory-search-service.js";
import { createInventoryAccess } from "../inventory-access.js";
import { scopeSql } from "../inventory-scope.js";
import { tokenizeSearch, normalizeSearchText, escapeLike } from "../../lib/search-tokens.js";
import { defineProvider, joinParts, fullName, safeTitle, enc } from "./helpers.js";

const MAX_IDS = 500;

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
    const exact = normalizeSearchText(q);
    const rows = await prisma.$queryRaw(Prisma.sql`
      SELECT i.id, i.name, i.serial_number, i.asset_tag, i.model, i.part_number, e.first_name, e.last_name, l.name AS location_name
      FROM inv_item i LEFT JOIN hr_employee e ON e.id = i.assigned_to_id LEFT JOIN inv_location l ON l.id = i.location_id AND l.company_id = i.company_id
      WHERE i.company_id = ${companyId}::uuid AND i.enabled = true AND i.id = ANY(${ids}::uuid[])
      ORDER BY
        CASE WHEN atlas_unaccent(lower(coalesce(i.serial_number, ''))) = ${exact}
              OR atlas_unaccent(lower(coalesce(i.asset_tag, ''))) = ${exact} THEN 0
          -- A partial serial ("termina en 52NT"): identifiers that start or end with it before plain mentions.
          WHEN atlas_unaccent(lower(coalesce(i.serial_number, ''))) LIKE ${`${escapeLike(exact)}%`} OR atlas_unaccent(lower(coalesce(i.serial_number, ''))) LIKE ${`%${escapeLike(exact)}`}
              OR atlas_unaccent(lower(coalesce(i.asset_tag, ''))) LIKE ${`${escapeLike(exact)}%`} OR atlas_unaccent(lower(coalesce(i.asset_tag, ''))) LIKE ${`%${escapeLike(exact)}`} THEN 1
          ELSE 2 END,
        i.name ASC
      LIMIT ${Number(limit) || 5}`);
    const items = rows.map((r) => {
      const own = normalizeSearchText([r.name, r.serial_number, r.asset_tag, r.model, r.part_number, r.first_name, r.last_name].join(" "));
      const outside = tokens.some((t) => !own.includes(t));
      const assignee = fullName(r.first_name, r.last_name);
      return {
        id: r.id,
        title: safeTitle("Equipo sin nombre", r.name, r.serial_number, r.asset_tag),
        subtitle: joinParts([r.serial_number && `Serie ${r.serial_number}`, r.location_name && `En ${r.location_name}`, assignee && `Asignado a ${assignee}`]),
        // Número de activo, shown as a badge on the result row.
        ...(r.asset_tag ? { badge: `# ${r.asset_tag}`, badgeLabel: "Número de activo" } : {}),
        icon: "Boxes",
        ...(outside ? { matchedIn: "Datos relacionados (notas, compras, resguardos, archivos)" } : {}),
      };
    });
    return { items, total: ids.length };
  },
});
