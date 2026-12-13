import { z } from 'zod';
import { createFilesService } from '../../services/files-service.js';
import { createContentIntelligence } from '../../services/content-intelligence/service.js';
import { insist } from '../config.js';
import { createMcpAccess } from '../access.js';

export function fileProcessingActions({ prisma, supabaseAdmin }) {
  const files = createFilesService({ prisma, supabaseAdmin });
  const content = createContentIntelligence({ prisma, filesService: files, supabaseAdmin });
  const args = (a, id) => ({ id, authUserId: a.actorAuthUserId, activeContext: { companyId: a.companyId, profileId: a.actorProfileId, isAdmin: a.isAdmin, permissionSet: a.permissionSet } });
  return [{ key: 'files.content.process', permission: 'files.assets.update', readPermission: 'files.assets.read',
    description: 'Solicitar OCR o reindexación del archivo autorizado; consume la cuota y política existentes. Requiere aprobación web.',
    inputSchema: z.strictObject({ fileId: z.uuid(), quality: z.enum(['fast', 'balanced', 'accurate']).default('balanced'), reprocess: z.boolean().default(false) }),
    async prepare(input, a) {
      const file = await files.getById(args(a, input.fileId));
      insist(file.enabled && file.entityId === a.companyId, 'not_found', 'Archivo no disponible.', 404);
      if (file.moduleKey && !['runly.files', 'atlas.files'].includes(file.moduleKey)) {
        const moduleKey = file.moduleKey.replace(/^atlas\./, 'runly.');
        insist(a.mcpScopes.includes(`${moduleKey.slice(6)}:read`), 'insufficient_scope', 'Autoriza el módulo de origen.', 403);
        await createMcpAccess(prisma).module(a, moduleKey);
      }
      const policy = await content.effective(a.companyId);
      insist(policy.profile !== 'OFF' && !policy.paused, 'processing_disabled', 'El procesamiento está desactivado o pausado.', 409);
      return { input, revision: file.contentRevision, policy,
        preview: { title: input.reprocess ? 'Reindexar archivo' : 'Procesar archivo', fields: [{ label: 'Archivo', value: file.originalName },
          { label: 'Calidad', value: input.quality }, { label: 'Efecto', value: 'Encolar reconocimiento con la política y cuotas de la empresa; no modifica el original.' }] } };
    },
    execute: (input, a) => content.request(args(a, input.fileId), input),
  }];
}
