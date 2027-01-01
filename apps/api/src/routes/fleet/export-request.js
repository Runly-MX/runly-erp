import { z } from "zod";
import { FleetServiceError } from "./fleet-service.js";

export const MAX_EXPORT_ROWS = 5000;
const selectionSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) });

// An export is a GET with the list's query; a selection arrives as a POST body
// because 1000 ids do not fit in a URL.
export async function readExportIds(c) {
  if (c.req.method !== "POST") return null;
  const parsed = selectionSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    throw new FleetServiceError("Selecciona entre 1 y 1000 registros para exportar.", 400);
  }
  return parsed.data.ids;
}
