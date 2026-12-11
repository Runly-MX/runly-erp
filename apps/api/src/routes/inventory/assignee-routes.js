import { Hono } from 'hono';
import { attachUserAvatarUrls } from '../../lib/attach-user-avatars.js';

const MAX_LIMIT = 50;

// Collaborators to assign items / custody to, searched on the server (the old picker loaded one
// capped list, so new or older people could not be found). ?ids= resolves the selected ones.
export function createInventoryAssigneeRouter({ prisma, requirePermission, supabaseAdmin = null }) {
  const router = new Hono();
  router.get('/inventory/assignees', requirePermission('inventory.assignment.read'), async (c) => {
    try {
      const companyId = c.get('companyId');
      const search = String(c.req.query('search') ?? '').trim().slice(0, 100);
      const ids = String(c.req.query('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean).slice(0, MAX_LIMIT);
      const limit = Math.min(Math.max(1, Number(c.req.query('limit')) || 30), MAX_LIMIT);
      const where = { companyId, enabled: true };
      if (ids.length) where.id = { in: ids };
      else if (search) {
        const words = search.split(/\s+/).slice(0, 4);
        // Every word must match some field, so "ana lopez" finds Ana López.
        where.AND = words.map((word) => ({
          OR: ['firstName', 'lastName', 'employeeCode', 'workEmail', 'personalEmail', 'jobTitle']
            .map((field) => ({ [field]: { contains: word, mode: 'insensitive' } })),
        }));
      }
      const rows = await prisma.hrEmployee.findMany({
        where,
        select: {
          id: true, firstName: true, lastName: true, employeeCode: true, workEmail: true, personalEmail: true, jobTitle: true,
          userProfileId: true, userProfile: { select: { email: true } },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        take: ids.length ? ids.length : limit,
      });
      // The employee's own photo (HR cover) wins over the linked account's avatar.
      const covers = rows.length ? await prisma.fileAsset.findMany({
        where: { entityId: companyId, moduleKey: { in: ['runly.hr', 'atlas.hr'] }, entityType: 'HrEmployee', isCover: true },
        select: { id: true, metadata: true },
      }) : [];
      const coverOf = new Map(covers.map((file) => [file.metadata?.sourceEntityId, file.id]));
      const people = rows.map((row) => ({
        id: row.id,
        name: [row.firstName, row.lastName].filter(Boolean).join(' ').trim(),
        employeeCode: row.employeeCode || null,
        email: row.workEmail || row.userProfile?.email || row.personalEmail || null,
        jobTitle: row.jobTitle || null,
        avatarFileId: coverOf.get(row.id) ?? undefined,
        userProfileId: row.userProfileId ?? undefined,
      }));
      await attachUserAvatarUrls(people, { prisma, supabaseAdmin, variant: 'thumb' }).catch(() => null);
      return c.json({ data: people.map(({ avatarFileId, userProfileId, ...rest }) => ({ ...rest, avatarUrl: rest.avatarUrl ?? null })) });
    } catch (err) {
      console.error('[GET /inventory/assignees]', err);
      return c.json({ error: 'No se pudieron cargar los colaboradores.' }, 500);
    }
  });
  return router;
}
