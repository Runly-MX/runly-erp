import { createUserAccessService } from './user-access-service.js';
import { parseMentionIds } from '../lib/mention-utils.js';
import { createActivityService } from './activity-service.js';
import { createInventoryAccess } from './inventory-access.js';
import { canViewItem, canWriteArea } from './inventory-scope.js';
import { createCompanyModuleService } from './company-module-service.js';

const NATIVE_COMMENT_TARGETS = {
  PurchaseRequest: ['purchaseRequest', 'purchases.request.read', 'purchases.request.update', 'purchases'],
  PurchaseQuote: ['purchaseQuote', 'purchases.quote.read', 'purchases.quote.manage', 'purchases'],
  PurchaseOrder: ['purchaseOrder', 'purchases.order.read', 'purchases.order.update', 'purchases'],
  PurchaseInvoice: ['purchaseInvoice', 'purchases.invoice.read', 'purchases.invoice.update', 'purchases'],
  PurchaseReceipt: ['purchaseReceipt', 'purchases.receipt.read', 'purchases.receipt.create', 'purchases'],
  FleetVehicle: ['fleetVehicle', 'fleet.vehicles.read', 'fleet.vehicles.update', 'fleet'],
  FleetDriver: ['fleetDriver', 'fleet.drivers.read', 'fleet.drivers.update', 'fleet'],
  FleetReport: ['fleetReport', 'fleet.reports.read', 'fleet.reports.update', 'fleet'],
};

export class CommentsServiceError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'CommentsServiceError';
    this.status = status;
  }
}

// Activity type prefix per commentable entity, so comments land in the
// record's audit trail (spec 2026-10-03-audit-trail-design §2.5).
const ACTIVITY_PREFIX = { InvItem: 'inventory.item', GrowthLead: 'growth.lead', Task: 'projects.task' };

export function createCommentsService({ prisma, activityService = null, inventoryAccess = createInventoryAccess({ prisma }) }) {
  const access = createUserAccessService({ prisma });
  const activity = activityService ?? createActivityService({ prisma });
  async function commentActivity({ entityType, entityId, companyId, actorId, author, kind, body = null }) {
    const prefix = ACTIVITY_PREFIX[entityType];
    if (!prefix) return;
    try {
      const name = [author?.firstName, author?.lastName].filter(Boolean).join(' ').trim() || 'Alguien';
      const text = String(body ?? '').replace(/\s+/g, ' ').trim();
      const snippet = text ? `: «${text.length > 120 ? `${text.slice(0, 120)}…` : text}»` : '';
      await activity.publish({
        companyId,
        actorId,
        type: `${prefix}.comment.${kind}`,
        entityType,
        entityId,
        summary: kind === 'add' ? `${name} comentó${snippet}` : `${name} eliminó un comentario`,
        severity: 'info',
      });
    } catch {
      // best effort: the comment itself already succeeded
    }
  }
  function entityPermission(entityType) {
    return { Task: 'projects.project.read', GrowthLead: 'growth.leads.read', InvItem: 'inventory.item.read' }[entityType];
  }
  async function assertEntity(entityType, entityId, companyId, userId, { write = false } = {}) {
    await access.assertCompanyMember(companyId, userId, entityPermission(entityType));
    const native = NATIVE_COMMENT_TARGETS[entityType];
    if (native) {
      await access.assertCompanyMember(companyId, userId, native[1]);
      if (write) await access.assertCompanyMember(companyId, userId, native[2]);
      const installed = await prisma.runlyModule.findMany({ where: { key: { in: [`runly.${native[3]}`, `atlas.${native[3]}`] }, enabled: true, status: 'INSTALLED' } });
      const disabled = await createCompanyModuleService({ prisma }).listDisabledModuleIds(companyId, { installedModules: installed });
      if (!installed.some(m => !disabled.has(m.id))) throw new CommentsServiceError('Módulo no disponible.', 403);
      const record = await prisma[native[0]].findFirst({ where: { id: entityId, companyId } });
      if (record && record.enabled !== false) return null;
      throw new CommentsServiceError('Recurso no encontrado.', 404);
    }
    if (entityType === 'GrowthLead') {
      if (await prisma.growthLead.findFirst({ where: { id: entityId, companyId }, select: { id: true } })) return null;
    } else if (entityType === 'InvItem') {
      // Area scoping: an item outside the actor's areas is 'not found' (write needs editor on the area).
      const item = await prisma.invItem.findFirst({ where: { id: entityId, companyId }, select: { id: true, areaId: true, createdById: true, assignedToId: true } });
      if (item) {
        const scope = await inventoryAccess.scopeFor({ companyId, actorId: userId });
        if (write ? canWriteArea(scope, item.areaId) : canViewItem(scope, item)) return null;
      }
    } else if (entityType === 'Task') {
      const task = await prisma.task.findFirst({ where: { id: entityId, project: { companyId } }, select: { projectId: true, project: { select: { ownerId: true } } } });
      if (task && (task.project.ownerId === userId || await prisma.projectMember.findFirst({ where: { projectId: task.projectId, userId }, select: { id: true } }))) return task.projectId;
    }
    throw new CommentsServiceError('Recurso no encontrado.', 404);
  }
  async function assertComment(commentId, userId, companyId, entityId) {
    if (!companyId || !entityId) throw new CommentsServiceError('Recurso no encontrado.', 404);
    const comment = await prisma.entityComment.findFirst({ where: { id: commentId, companyId, entityId } });
    if (!comment) throw new CommentsServiceError('Recurso no encontrado.', 404);
    const projectId = await assertEntity(comment.entityType, comment.entityId, companyId, userId);
    return { comment, projectId };
  }

  async function resolveProfileId(authUserId) {
    if (!authUserId) return null;
    const profile = await prisma.userProfile.findFirst({
      where: { authUserId, enabled: true },
      select: { id: true },
    });
    return profile?.id ?? null;
  }

  async function listComments(entityType, entityId, companyId, userId) {
    await assertEntity(entityType, entityId, companyId, userId);
    return prisma.entityComment.findMany({
      where: { entityType, entityId, companyId },
      include: {
        author: { select: { id: true, firstName: true, lastName: true, avatarFileId: true } },
        mentions: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
        reactions: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async function createComment(entityType, entityId, authorAuthId, body, companyId) {
    const authorId = await resolveProfileId(authorAuthId);
    if (!authorId) throw new CommentsServiceError('Autor no encontrado.', 404);
    if (!body?.trim()) throw new CommentsServiceError('El comentario no puede estar vacío.', 400);

    const projectId = await assertEntity(entityType, entityId, companyId, authorId, { write: true });
    const mentionIds = parseMentionIds(body);
    await access.assertCandidates({ companyId, userIds: mentionIds, projectId, permission: entityPermission(entityType) });

    const comment = await prisma.entityComment.create({
      data: {
        companyId,
        entityType,
        entityId,
        authorId,
        body: body.trim(),
        mentions: mentionIds.length
          ? { create: mentionIds.map((userId) => ({ userId })) }
          : undefined,
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true, avatarFileId: true } },
        mentions: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
        reactions: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
      },
    });

    await commentActivity({ entityType, entityId, companyId, actorId: authorId, author: comment.author, kind: 'add', body: comment.body });
    return comment;
  }

  async function updateComment(commentId, authorAuthId, body, companyId, entityId) {
    const authorId = await resolveProfileId(authorAuthId);
    if (!authorId) throw new CommentsServiceError('Autor no encontrado.', 404);
    if (!body?.trim()) throw new CommentsServiceError('El comentario no puede estar vacío.', 400);

    const { comment: existing, projectId } = await assertComment(commentId, authorId, companyId, entityId);
    if (!existing) throw new CommentsServiceError('Comentario no encontrado.', 404);
    if (existing.authorId !== authorId) throw new CommentsServiceError('No tienes permiso para editar este comentario.', 403);

    const mentionIds = parseMentionIds(body);
    await access.assertCandidates({ companyId, userIds: mentionIds, projectId, permission: entityPermission(existing.entityType) });

    await prisma.entityCommentMention.deleteMany({ where: { commentId } });

    const comment = await prisma.entityComment.update({
      where: { id: commentId },
      data: {
        body: body.trim(),
        editedAt: new Date(),
        mentions: mentionIds.length
          ? { create: mentionIds.map((userId) => ({ userId })) }
          : undefined,
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true, avatarFileId: true } },
        mentions: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
        reactions: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
      },
    });

    return comment;
  }

  async function deleteComment(commentId, requesterAuthId, companyId, entityId) {
    const requesterId = await resolveProfileId(requesterAuthId);
    if (!requesterId) throw new CommentsServiceError('Usuario no encontrado.', 404);

    const { comment: existing } = await assertComment(commentId, requesterId, companyId, entityId);
    if (!existing) throw new CommentsServiceError('Comentario no encontrado.', 404);
    if (existing.authorId !== requesterId) throw new CommentsServiceError('No tienes permiso para eliminar este comentario.', 403);

    await prisma.entityComment.delete({ where: { id: commentId } });
    const author = await prisma.userProfile.findUnique({ where: { id: requesterId }, select: { firstName: true, lastName: true } }).catch(() => null);
    await commentActivity({ entityType: existing.entityType, entityId: existing.entityId, companyId, actorId: requesterId, author, kind: 'remove' });
  }

  async function toggleReaction(commentId, userAuthId, emoji, companyId, entityId) {
    const userId = await resolveProfileId(userAuthId);
    if (!userId) throw new CommentsServiceError('Usuario no encontrado.', 404);
    await assertComment(commentId, userId, companyId, entityId);
    if (!emoji?.trim()) throw new CommentsServiceError('Emoji requerido.', 400);

    const existing = await prisma.entityCommentReaction.findFirst({
      where: { commentId, userId, emoji },
    });

    if (existing) {
      await prisma.entityCommentReaction.delete({ where: { id: existing.id } });
      return { removed: true, emoji };
    }

    const reaction = await prisma.entityCommentReaction.create({
      data: { commentId, userId, emoji },
      include: { user: { select: { id: true, firstName: true, lastName: true } } },
    });
    return { removed: false, reaction };
  }

  return { listComments, createComment, updateComment, deleteComment, toggleReaction };
}
