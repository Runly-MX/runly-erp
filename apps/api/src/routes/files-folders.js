// Folder tree + folder public links for runly.files (authenticated). The
// anonymous side lives in files-public.js (GET /public/folders/:token).
import { Hono } from "hono";
import { z } from "zod";
import { fileShareLinkCreateSchema } from "@runly/validators";
import { createFilesFolders } from "../services/files/folders.js";
import { createFilesWorkspace } from "../services/files/workspace.js";
import { createFilesTrash } from "../services/files/trash.js";
import { FileAccessError } from "../services/files/access.js";
import { FilesServiceError } from "../services/files-service.js";
import { tenantActiveContext } from "../lib/active-context.js";

export function createFilesFoldersRouter({ prisma, supabaseAdmin, filesService, authMiddleware, requirePermission }) {
  const app = new Hono();
  const people = createFilesWorkspace({ prisma, supabaseAdmin, filesService });
  const service = createFilesFolders({ prisma, filesService, people });
  const trash = createFilesTrash({ prisma, filesService, folders: service });
  const id = z.uuid();
  const scope = z.enum(["PRIVATE", "COMPANY"]);
  const createSchema = z.strictObject({ name: z.string().min(1).max(120), parentId: id.nullable().optional(), scope: scope.optional() });
  const updateSchema = z.strictObject({ name: z.string().min(1).max(120).optional(), scope: scope.optional(), parentId: id.nullable().optional() });
  const moveSchema = z.strictObject({ fileIds: z.array(id).min(1).max(200), folderId: id.nullable() });
  const membersSchema = z.strictObject({ userIds: z.array(id).min(1).max(50) });
  const auth = [authMiddleware, requirePermission("files.assets.read")];

  const handle = (fallback, run, status = 200) => async (c) => {
    try {
      const base = { authUserId: c.get("authUserId"), activeContext: tenantActiveContext(c) };
      return c.json({ data: await run(c, base) }, status);
    } catch (error) {
      if (error instanceof z.ZodError || error instanceof SyntaxError) return c.json({ error: "Solicitud inválida." }, 400);
      if (error instanceof FilesServiceError || error instanceof FileAccessError) return c.json({ error: error.message }, error.status);
      console.error("[runly.files] folders route error", error);
      // Transaction expired / connection pool or DB timeout: say so, nothing was changed (the transaction rolled back).
      if (["P2028", "P2024", "P1008", "P2034"].includes(error?.code)) {
        return c.json({ error: "La operación tardó demasiado y no se aplicó ningún cambio. Intenta de nuevo en unos minutos; si se repite, avisa al administrador." }, 503);
      }
      return c.json({ error: fallback }, 500);
    }
  };

  app.get("/files/folders", ...auth, handle("No se pudieron cargar las carpetas.", (c, base) => service.tree(base)));
  app.get("/files/folders/records", ...auth, handle("No se pudieron cargar las carpetas del módulo.", (c, base) =>
    service.records({ ...base, moduleKey: z.string().min(1).max(120).parse(c.req.query("moduleKey")) })));
  app.get("/files/folders/:id/members", ...auth, handle("No se pudieron cargar las personas.", (c, base) => service.listMembers({ ...base, folderId: id.parse(c.req.param("id")) })));
  app.get("/files/folders/:id/candidates", ...auth, handle("No se pudieron cargar las personas.", (c, base) =>
    service.memberCandidates({ ...base, folderId: id.parse(c.req.param("id")), q: z.string().max(100).optional().parse(c.req.query("q")) })));
  app.post("/files/folders/:id/members", ...auth, handle("No se pudo compartir la carpeta.", async (c, base) =>
    service.addMembers({ ...base, folderId: id.parse(c.req.param("id")), ...membersSchema.parse(await c.req.json()) })));
  app.delete("/files/folders/:id/members/:userId", ...auth, handle("No se pudo quitar a la persona.", (c, base) =>
    service.removeMember({ ...base, folderId: id.parse(c.req.param("id")), userId: id.parse(c.req.param("userId")) })));
  app.post("/files/folders", ...auth, handle("No se pudo crear la carpeta.", async (c, base) => service.create({ ...base, ...createSchema.parse(await c.req.json()) }), 201));
  app.post("/files/folders/move-files", ...auth, handle("No se pudieron mover los archivos.", async (c, base) => service.moveFiles({ ...base, ...moveSchema.parse(await c.req.json()) })));
  app.patch("/files/folders/:id", ...auth, handle("No se pudo actualizar la carpeta.", async (c, base) => service.update({ ...base, id: id.parse(c.req.param("id")), ...updateSchema.parse(await c.req.json()) })));
  app.delete("/files/folders/:id", ...auth, handle("No se pudo eliminar la carpeta.", (c, base) => service.remove({ ...base, id: id.parse(c.req.param("id")) })));
  // Papelera (spec 2026-12-23-files-trash-design). DELETE /files/folders/:id above sends the folder to the trash.
  const trashAuth = [authMiddleware, requirePermission("files.assets.delete")];
  const itemsSchema = z.strictObject({ fileIds: z.array(id).max(2000).default([]), folderIds: z.array(id).max(200).default([]) });
  app.get("/files/folders/trash", ...auth, handle("No se pudo cargar la papelera.", (c, base) => service.listTrash(base)));
  app.post("/files/trash", ...trashAuth, handle("No se pudo mover a la papelera.", async (c, base) => trash.trash({ ...base, ...itemsSchema.parse(await c.req.json()) })));
  app.post("/files/trash/restore", ...trashAuth, handle("No se pudo restaurar.", async (c, base) => trash.restore({ ...base, ...itemsSchema.parse(await c.req.json()) })));
  app.post("/files/trash/purge", ...trashAuth, handle("No se pudo eliminar definitivamente.", async (c, base) => trash.purge({ ...base, ...itemsSchema.parse(await c.req.json()) })));
  app.post("/files/trash/empty", ...trashAuth, handle("No se pudo vaciar la papelera.", (c, base) => trash.empty(base)));
  app.get("/files/folders/:id/links", ...auth, handle("No se pudieron cargar los enlaces.", (c, base) => service.listLinks({ ...base, folderId: id.parse(c.req.param("id")) })));
  app.post("/files/folders/:id/links", ...auth, handle("No se pudo crear el enlace.", async (c, base) =>
    service.createLink({ ...base, folderId: id.parse(c.req.param("id")), input: fileShareLinkCreateSchema.parse(await c.req.json().catch(() => ({}))) }), 201));
  app.post("/files/folders/:id/links/:linkId/revoke", ...auth, handle("No se pudo revocar el enlace.", (c, base) =>
    service.revokeLink({ ...base, folderId: id.parse(c.req.param("id")), linkId: id.parse(c.req.param("linkId")) })));
  return app;
}
