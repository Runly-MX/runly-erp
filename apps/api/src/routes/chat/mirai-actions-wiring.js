// apps/api/src/routes/chat/mirai-actions-wiring.js
//
// Builds the MirAI capability stack (registry + proposals + module tools +
// routes) from each module's mirai-capabilities.js. A new module adds one
// line to `capabilities`. Also owns the confirmation note posted back to chat.
import { createScopedErpContextResolver } from "./mirai-scoped-context.js";
import { createMiraiCapabilityRegistry } from "./mirai-capability-registry.js";
import { createBulkLifecycle } from "./mirai-bulk-actions.js";
import { createMiraiProposalService } from "./mirai-proposal-service.js";
import { compactSchema, createModuleToolset } from "./mirai-module-tools.js";
import { createMiraiProposalRoutes } from "./mirai-proposal-routes.js";
import { createCalendarMiraiCapabilities } from "../calendar/mirai-capabilities.js";
import { createCalendarEventEffects } from "../calendar/calendar-event-effects.js";
import { createPfmMiraiCapabilities } from "../pfm/mirai-capabilities.js";
import { createInventoryMiraiCapabilities } from "../inventory/mirai-capabilities.js";
import { createContactsMiraiCapabilities } from "../contacts/mirai-capabilities.js";
import { createPurchasesMiraiCapabilities } from "../purchases/mirai-capabilities.js";
import { createProjectsMiraiCapabilities } from "../projects/mirai-capabilities.js";
import { createProjectsTaskEffects } from "../projects/projects-task-effects.js";
import { createProjectsNotificationService } from "../projects/projects-notification-service.js";
import { createProjectsCalendarBridge } from "../projects/projects-calendar-bridge.js";
import { createNotesMiraiCapabilities } from "../notes/mirai-capabilities.js";
import { createHrMiraiCapabilities } from "../hr/mirai-capabilities.js";
import { createFleetMiraiCapabilities } from "../fleet/mirai-capabilities.js";
import { createLedgerMiraiCapabilities } from "../ledger/mirai-capabilities.js";
import { createCanvasMiraiCapabilities } from "../canvas/mirai-capabilities.js";
import { createStudioMiraiCapabilities } from "../studio/mirai-capabilities.js";
import { createAttendanceMiraiCapabilities } from "../attendance/mirai-capabilities.js";
import { createAutomationsMiraiCapabilities } from "../automations/mirai-capabilities.js";
import { createDocumentsMiraiCapabilities } from "../documents/mirai-capabilities.js";
import { createGrowthMiraiCapabilities } from "../growth/mirai-capabilities.js";
import { createCallsMiraiCapabilities } from "../calls/mirai-capabilities.js";
import { createPosMiraiCapabilities } from "../pos/mirai-capabilities.js";
import { guardUpdates, homeActionAllowed, writesEnabled } from "./mirai-write-policy.js";
import { addBulkActions } from "./mirai-bulk-actions.js";
import { addEnterpriseActions } from "./mirai-enterprise-actions.js";
import { panelActionVisible, refreshPolicy } from "./mirai-enterprise-catalog.js";
import { createCapabilityRegistry } from "../../mcp/registry.js";
import { createChatAttachmentAccess } from "./chat-attachment-access.js";

function createActionNotePoster({ prisma, broadcaster }) {
  return async function postNote({ proposal, text }) {
    const body = String(text).slice(0, 2000);
    if (proposal.surface === "panel") {
      if (!proposal.thread_id) return;
      await prisma.$executeRaw`
        INSERT INTO chat_mirai_message (thread_id, role, content)
        VALUES (${proposal.thread_id}::uuid, 'system', ${body})
      `;
      return;
    }
    const conversationId = proposal.conversation_id;
    const [msg] = await prisma.$queryRaw`
      INSERT INTO chat_messages (conversation_id, sender_user_id, sender_type, body, message_type)
      VALUES (${conversationId}::uuid, NULL, 'system', ${body}, 'system')
      RETURNING id, created_at
    `;
    await prisma.$executeRaw`
      UPDATE chat_conversations
      SET last_message_id = ${msg.id}::uuid, last_message_at = ${msg.created_at}, updated_at = NOW()
      WHERE id = ${conversationId}::uuid
    `;
    if (broadcaster) {
      const members = await prisma.$queryRaw`
        SELECT user_id FROM chat_conversation_members WHERE conversation_id = ${conversationId}::uuid AND left_at IS NULL
      `;
      broadcaster.broadcastToUsers(members.map((m) => m.user_id.toString()), "chat.message.new", {
        conversationId, messageId: msg.id, senderName: "MirAI",
      }).catch(() => {});
    }
  };
}

// The existing declarations are also consumed by the neutral discovery catalog.
// No tool is activated or executed by constructing these contracts.
export function createMiraiModuleCapabilities({prisma,broadcaster=null,notificationService=null,calendarEventService,attachments=null}) {
  return [
    createCalendarMiraiCapabilities({
      prisma,
      eventService: calendarEventService,
      effects: createCalendarEventEffects({ prisma, broadcaster }),
    }),
    createPfmMiraiCapabilities({ prisma }),
    createInventoryMiraiCapabilities({ prisma }),
    createContactsMiraiCapabilities({ prisma }),
    createPurchasesMiraiCapabilities({ prisma, broadcaster }),
    createProjectsMiraiCapabilities({
      prisma,
      effects: createProjectsTaskEffects({
        prisma,
        notifSvc: createProjectsNotificationService({ prisma, notificationService }),
        bridge: createProjectsCalendarBridge({ prisma }),
        broadcaster,
      }),
    }),
    createNotesMiraiCapabilities({ prisma, broadcaster }),
    createHrMiraiCapabilities({ prisma }),
    createFleetMiraiCapabilities({ prisma }),
    createLedgerMiraiCapabilities({ prisma, attachments }),
    createCanvasMiraiCapabilities({ prisma, broadcaster }),
    createStudioMiraiCapabilities({ prisma, broadcaster }),
    createAttendanceMiraiCapabilities({ prisma }),
    createAutomationsMiraiCapabilities({ prisma }),
    createDocumentsMiraiCapabilities({ prisma }),
    createGrowthMiraiCapabilities({ prisma }),
    createCallsMiraiCapabilities({ prisma }),
    createPosMiraiCapabilities({ prisma }),
  ];
}

export function createMiraiActionsStack({ getResultSets = null, prisma, broadcaster = null, notificationService = null, resolveUserContext, calendarEventService, listMessages = null, signAttachmentUrl = null }) {
  // Lets capabilities read chat attachments with the caller's own access (ledger statement import).
  const attachments = listMessages && signAttachmentUrl
    ? createChatAttachmentAccess({ prisma, listMessages, signAttachmentUrl })
    : null;
  let mcpRegistry = null; // MCP adapters are built on first use of a bridged action, never at boot
  const getRegistry = () => (mcpRegistry ??= createCapabilityRegistry({ prisma }));
  const capabilities=addEnterpriseActions(addBulkActions(guardUpdates(createMiraiModuleCapabilities({prisma,broadcaster,notificationService,calendarEventService,attachments}),prisma),{prisma,getResultSets}),{prisma,getRegistry});
  const resolveScopedErpContext = createScopedErpContextResolver({ prisma, resolveUserContext });
  const registry = createMiraiCapabilityRegistry({ prisma, resolveScopedErpContext, capabilities, actionVisible: (key, companyId) => panelActionVisible(key, companyId), refresh: () => refreshPolicy() });
  if (writesEnabled(process.env) && process.env.MIRAI_CONTEXT_PROFILE !== "standard") console.warn("[runly.chat] MIRAI_UNIVERSAL_WRITES is on but MIRAI_CONTEXT_PROFILE is not 'standard': bulk proposals exceed the reduced input budget and will be refused.");
  const proposalService = createMiraiProposalService({
    prisma, registry, postNote: createActionNotePoster({ prisma, broadcaster }),
    allowAction: async (ctx, key) => { if (ctx.surface !== "home") return true; await refreshPolicy(); return homeActionAllowed(process.env, key, ctx.companyId); },
    lifecycle: createBulkLifecycle({ prisma, getResultSets }),
  });
  const toolset = createModuleToolset({ prisma, registry, proposalService });
  return {
    proposalService,
    moduleTools: {
      toolset,
      attachMessage: proposalService.attachMessage,
      // CIA02: an action's contract (description + compact parameters) for the conversational planner; null when the reader cannot use it.
      describeAction: async (ctx, key) => { const r = await registry.resolve(ctx, key); return r.error ? null : { accion: key, idParam: r.action.parameters?.required?.[0] ?? Object.keys(r.action.parameters?.properties ?? {}).find((k) => /Id$/.test(k)), descripcion: String(r.action.description ?? '').slice(0, 300), parametros: compactSchema(r.action.parameters), paramKeys: Object.keys(r.action.parameters?.properties ?? {}) }; },
    },
    createRoutes: ({ requirePermission, resolveProfileId }) =>
      createMiraiProposalRoutes({ requirePermission, proposalService, resolveProfileId }),
  };
}
