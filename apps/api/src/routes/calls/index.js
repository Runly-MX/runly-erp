import { Hono } from "hono";
import { z } from "zod";
import {
  callCreateSchema,
  callRingSchema,
  callLinkPatchSchema,
  callInviteSchema,
} from "@runly/validators";
import { createCallService, CallServiceError } from "./call-service.js";
import { createCallLinksService, CallLinkError } from "./call-links-service.js";
import { createCallMemberModerationService } from "./call-member-moderation-service.js";
import { createCallGuestService, CallGuestError } from "./call-guest-service.js";
import { createCallMessagesService, CallMessageError } from "./call-messages-service.js";
import { createCallRecordingService, CallRecordingError } from "./call-recording-service.js";
import { createCallTranscriptService, CallTranscriptError } from "./call-transcript-service.js";
import { createCallTranscriptAnalysisService, CallTranscriptAnalysisError } from "./call-transcript-analysis-service.js";
import { createTranscriptVocabularyService, TranscriptVocabularyError } from "./call-transcript-vocabulary.js";
import { createCallTranscriptDocumentService, CallTranscriptDocumentError } from "./call-transcript-document-service.js";
import { publishCallEvent } from "./call-automation-events.js";
import { createTasksService } from "../projects/tasks-service.js";
import { createCalendarEventService } from "../calendar/calendar-event-service.js";
import { callTranscriptCommitProposalsSchema } from "@runly/validators";
import { buildRecordingReadyMessage, buildTranscriptReadyMessage } from "./call-system-messages.js";
import { createGuestCallRouter } from "./guest-routes.js";

const callIdSchema = z.string().uuid();
const conversationIdSchema = z.string().uuid();
const recordingIdSchema = z.string().uuid();
const transcriptIdSchema = z.string().uuid();
const transcriptionSettingsSchema = z.object({
  engine: z.enum(["LOCAL", "GROQ"]),
  acknowledgeExternal: z.boolean().optional(),
});
const transcriptionTermSchema = z.object({
  term: z.string().trim().min(1).max(80),
  heardAs: z.string().trim().max(80).optional(),
});
const segmentEditSchema = z.object({
  text: z.string().max(4000).optional(),
  revert: z.boolean().optional(),
});

function handleError(c, error, fallback) {
  if (
    error instanceof CallServiceError
    || error instanceof CallLinkError
    || error instanceof CallGuestError
    || error instanceof CallMessageError
    || error instanceof CallRecordingError
    || error instanceof CallTranscriptError
    || error instanceof CallTranscriptAnalysisError
    || error instanceof CallTranscriptDocumentError
    || error instanceof TranscriptVocabularyError
  ) {
    return c.json(
      {
        error: error.message,
        ...(error.details ? { details: error.details } : {}),
        ...(error.reason ? { reason: error.reason } : {}),
      },
      error.status,
    );
  }
  if (error?.name === "ZodError") {
    return c.json({ error: (error.errors ?? error.issues)?.[0]?.message ?? "Datos invalidos." }, 422);
  }
  console.error("[runly.calls]", error?.stack ?? error);
  return c.json({ error: fallback }, 500);
}

export function createCallsRouter({
  prisma,
  supabaseAdmin = null,
  authMiddleware,
  requirePermission,
  notificationService = null,
  broadcaster = null,
  deliveryWorker = null,
  smtpService = null,
  service = null,
  recordingService: recordingServiceOverride = null,
  transcriptService: transcriptServiceOverride = null,
}) {
  const app = new Hono();
  const internal = new Hono();

  const calls = service ?? createCallService({ prisma, notificationService, broadcaster, deliveryWorker });
  const linksService = createCallLinksService({ prisma, smtpService, callService: calls, supabaseAdmin });
  const memberModeration = createCallMemberModerationService({ prisma, callService: calls });
  const guestService = createCallGuestService({
    prisma, supabaseAdmin, linksService, callService: calls, broadcaster, notificationService,
  });
  const messagesService = createCallMessagesService({ prisma, guestService, broadcaster });
  // Test-only escape hatch, mirroring `service` above: lets call-routes.test.js
  // inject a fake recording service instead of exercising the real Prisma
  // model + LiveKit Egress client through the router's HTTP layer.
  const recordingService = recordingServiceOverride ?? createCallRecordingService({
    prisma, callService: calls, supabaseAdmin,
    onRecordingReady: async (rec) => {
      const msg = buildRecordingReadyMessage({ recordingId: rec.id, durationMs: rec.durationMs });
      await calls.postSystemMessage(rec.conversationId, msg);
      await publishCallEvent(prisma, "calls.recording.ready", { id: rec.id, callId: rec.callId, durationMs: rec.durationMs });
    },
  });
  async function logAudit({ companyId, actorId, entityType, entityId, action, before = null, after = null }) {
    await prisma.auditLog.create({ data: { companyId, actorId, entityType, entityId, action, before, after } });
  }
  const vocabularyService = createTranscriptVocabularyService({ prisma });
  const transcriptService = transcriptServiceOverride ?? createCallTranscriptService({
    prisma, supabaseAdmin, logAudit, callService: calls, vocabularyService,
    onTranscriptReady: async (t) => {
      const msg = buildTranscriptReadyMessage({ transcriptId: t.id, durationMs: t.durationMs });
      await calls.postSystemMessage(t.conversationId, msg);
      await publishCallEvent(prisma, "calls.transcript.ready", { id: t.id, callId: t.callId, durationMs: t.durationMs, language: t.language ?? t.requestedLanguage });
    },
  });
  const documentService = createCallTranscriptDocumentService({ prisma });
  const analysisService = createCallTranscriptAnalysisService({
    prisma,
    documentService,
    vocabularyService,
    tasksService: createTasksService({ prisma }),
    calendarService: createCalendarEventService({ prisma }),
    logAudit,
  });

  if (!service) {
    calls.startExpirySweeper();
    const t = setInterval(() => { guestService.sweepAbandonedGuests().catch(() => {}); }, 30_000);
    t.unref?.();
    const rt = setInterval(() => { recordingService.reconcileActiveRecordings().catch(() => {}); }, 30_000);
    rt.unref?.();
    const ct = setInterval(() => { recordingService.cleanupExpiredRecordings().catch(() => {}); }, 60 * 60 * 1000);
    ct.unref?.();
    const trt = setInterval(() => { transcriptService.reconcileReadyTranscripts().catch(() => {}); }, 20_000);
    trt.unref?.();
    const ttt = setInterval(() => { transcriptService.reconcileActiveTranscriptTracks().catch(() => {}); }, 30_000);
    ttt.unref?.();
    const tct = setInterval(() => { transcriptService.cleanupExpiredTranscripts().catch(() => {}); }, 60 * 60 * 1000);
    tct.unref?.();
  }

  // ---- unauthenticated guest routes (no authMiddleware) ----
  app.route("/calls/guest", createGuestCallRouter({ guestService, messagesService }));

  internal.use("*", authMiddleware);

  async function profileId(c) {
    const rows = await prisma.$queryRaw`SELECT id FROM user_profile WHERE auth_user_id = ${c.get("authUserId")} LIMIT 1`;
    if (!rows.length) throw new CallServiceError("Perfil no encontrado.", 404);
    return rows[0].id;
  }

  internal.get("/config", async (c) => c.json({ data: await calls.getConfigStatus() }));

  internal.get("/current", async (c) => {
    try { return c.json({ data: await calls.getCurrentCall({ authUserId: c.get("authUserId") }) }); }
    catch (error) { return handleError(c, error, "Error obteniendo la llamada actual."); }
  });

  internal.post("/", async (c) => {
    try {
      const payload = callCreateSchema.parse(await c.req.json());
      const data = await calls.createCall({ authUserId: c.get("authUserId"), ...payload });
      return c.json({ data }, 201);
    } catch (error) { return handleError(c, error, "Error iniciando la llamada."); }
  });

  // Live calls across the caller's conversations (chat list + chat home).
  internal.get("/live", async (c) => {
    try { return c.json({ data: await calls.listLiveCalls({ authUserId: c.get("authUserId") }) }); }
    catch (error) { return handleError(c, error, "Error consultando las llamadas en curso."); }
  });

  // "Unirse con un ID": a member gets the conversation and its live call; anyone
  // else only learns the ID is valid and joins through the guest page.
  internal.get("/links/resolve", async (c) => {
    try {
      const { code, token } = c.req.query();
      if (!code && !token) return c.json({ error: "Escribe el ID de la reunión." }, 422);
      const link = await linksService.resolveLinkForJoin({ code: token ? null : code, token: token || null });
      try {
        const live = await calls.getConversationLiveCall({ authUserId: c.get("authUserId"), conversationId: link.conversationId });
        return c.json({ data: { member: true, conversationId: link.conversationId, live } });
      } catch (error) {
        if (error instanceof CallServiceError && error.status === 404) return c.json({ data: { member: false } });
        throw error;
      }
    } catch (error) { return handleError(c, error, "No se pudo buscar la reunión."); }
  });

  // Live call/meeting of a conversation, for the "Unirse" banner.
  internal.get("/conversations/:conversationId/live", async (c) => {
    try {
      const conversationId = callIdSchema.parse(c.req.param("conversationId"));
      return c.json({ data: await calls.getConversationLiveCall({ authUserId: c.get("authUserId"), conversationId }) });
    } catch (error) { return handleError(c, error, "Error consultando la reunión en curso."); }
  });

  // Ring specific members from inside a live call ("Llamar").
  internal.post("/:callId/ring", async (c) => {
    try {
      const callId = callIdSchema.parse(c.req.param("callId"));
      const { profileIds } = callRingSchema.parse(await c.req.json());
      return c.json({ data: await calls.ringParticipants({ authUserId: c.get("authUserId"), callId, profileIds }) });
    } catch (error) { return handleError(c, error, "No se pudo llamar a los participantes."); }
  });

  // Host moderation of internal members (people panel): mute / remove.
  for (const [action, method] of [["mute", "muteMember"], ["remove", "removeMember"]]) {
    internal.post(`/:callId/participants/:profileId/${action}`, async (c) => {
      try {
        const callId = callIdSchema.parse(c.req.param("callId"));
        const targetId = callIdSchema.parse(c.req.param("profileId"));
        const data = await memberModeration[method]({ profileId: await profileId(c), callId, targetId });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "No se pudo moderar al participante."); }
    });
  }

  // ---- guest link (by conversation) ----
  internal.get("/conversations/:conversationId/link", async (c) => {
    try {
      const conversationId = conversationIdSchema.parse(c.req.param("conversationId"));
      return c.json({ data: { link: await linksService.getLink({ conversationId, profileId: await profileId(c) }) } });
    } catch (error) { return handleError(c, error, "Error obteniendo el enlace."); }
  });
  internal.post("/conversations/:conversationId/link", async (c) => {
    try {
      const conversationId = conversationIdSchema.parse(c.req.param("conversationId"));
      return c.json({ data: { link: await linksService.getOrCreateLink({ conversationId, profileId: await profileId(c) }) } });
    } catch (error) { return handleError(c, error, "Error creando el enlace."); }
  });
  internal.patch("/conversations/:conversationId/link", async (c) => {
    try {
      const conversationId = conversationIdSchema.parse(c.req.param("conversationId"));
      const patch = callLinkPatchSchema.parse(await c.req.json());
      return c.json({ data: { link: await linksService.updateLink({ conversationId, profileId: await profileId(c), patch }) } });
    } catch (error) { return handleError(c, error, "Error actualizando el enlace."); }
  });
  internal.delete("/conversations/:conversationId/link", async (c) => {
    try {
      const conversationId = conversationIdSchema.parse(c.req.param("conversationId"));
      return c.json({ data: await linksService.revokeLink({ conversationId, profileId: await profileId(c), guestService }) });
    } catch (error) { return handleError(c, error, "Error revocando el enlace."); }
  });
  internal.post("/conversations/:conversationId/link/invites", async (c) => {
    try {
      const conversationId = conversationIdSchema.parse(c.req.param("conversationId"));
      const { emails, scheduledAt, scheduledEndAt } = callInviteSchema.parse(await c.req.json());
      return c.json({ data: await linksService.sendInvites({ conversationId, profileId: await profileId(c), emails, scheduledAt, scheduledEndAt }) });
    } catch (error) { return handleError(c, error, "Error enviando invitaciones."); }
  });

  // ---- guest moderation (by call) ----
  internal.get("/:callId/guests", async (c) => {
    try {
      const callId = callIdSchema.parse(c.req.param("callId"));
      return c.json({ data: await guestService.listCallGuests({ profileId: await profileId(c), callId }) });
    } catch (error) { return handleError(c, error, "Error obteniendo invitados."); }
  });
  for (const action of ["admit", "deny", "kick"]) {
    internal.post(`/:callId/guests/:guestId/${action}`, async (c) => {
      try {
        const callId = callIdSchema.parse(c.req.param("callId"));
        const guestId = z.string().uuid().parse(c.req.param("guestId"));
        const fn = { admit: "admitGuest", deny: "denyGuest", kick: "kickGuest" }[action];
        return c.json({ data: await guestService[fn]({ profileId: await profileId(c), callId, guestId }) });
      } catch (error) { return handleError(c, error, `Error al ${action}.`); }
    });
  }
  internal.post("/:callId/guests/:guestId/mute", async (c) => {
    try {
      const callId = callIdSchema.parse(c.req.param("callId"));
      const guestId = z.string().uuid().parse(c.req.param("guestId"));
      const { muted } = z.object({ muted: z.boolean() }).parse(await c.req.json());
      return c.json({ data: await guestService.muteGuest({ profileId: await profileId(c), callId, guestId, muted }) });
    } catch (error) { return handleError(c, error, "Error al silenciar."); }
  });

  // Recording a call also captures each participant's microphone separately
  // (V2), so its transcript can say who said what. Transcribing the mixed
  // recording afterwards (V1) cannot attribute speakers. Best-effort: a
  // capture failure never fails the recording itself.
  async function startLinkedTrackCapture(c, { callId, profileId, recordingId }) {
    const ctx = c.get("userContext");
    if (!ctx?.isAdmin && !ctx?.permissionSet?.has("chat.calls.transcript.request")) return;
    try {
      await transcriptService.requestTrackTranscription({ callId, requestedByUserId: profileId, profileId, recordingId });
    } catch (error) {
      if (error?.status === 409) {
        // A capture was already running (started from the captions button) —
        // link it to this recording so the gallery shows it.
        await prisma.callTranscript.updateMany({
          where: { callId, sourceKind: "PER_TRACK", status: "CAPTURING", recordingId: null },
          data: { recordingId },
        }).catch(() => {});
        return;
      }
      console.warn("[runly.calls] No se pudo iniciar la captura por pista con la grabación:", callId, error?.message ?? error);
    }
  }

  internal.post(
    "/:callId/recording/start",
    requirePermission("chat.calls.record"),
    async (c) => {
      try {
        const callId = callIdSchema.parse(c.req.param("callId"));
        // requirePermission's middleware already resolved and set this —
        // it is user_profile.id, the same identifier space profileId(c)
        // resolves via raw SQL on unguarded routes below. The recording
        // service still enforces "is THIS user a member of THIS call's
        // conversation" (assertMember) — chat.calls.record alone only
        // proves the caller's role carries the permission somewhere.
        const profileId = c.get("userId");
        // The client picks the canvas orientation from the cameras in the
        // call (see calls/lib/videoAspect.js recordingOrientation).
        const body = await c.req.json().catch(() => ({}));
        const orientation = body?.orientation === "portrait" ? "portrait" : "landscape";
        const data = await recordingService.startRecording({ callId, startedByUserId: profileId, profileId, orientation });
        // Not awaited: starting track egress can take many seconds (or time
        // out) while the composite egress spins up; the recording response
        // must not wait for it.
        startLinkedTrackCapture(c, { callId, profileId, recordingId: data.id }).catch(() => {});
        return c.json({ data }, 201);
      } catch (error) { return handleError(c, error, "Error iniciando la grabación."); }
    },
  );
  internal.post(
    "/:callId/recording/stop",
    requirePermission("chat.calls.record"),
    async (c) => {
      try {
        const callId = callIdSchema.parse(c.req.param("callId"));
        const data = await recordingService.stopRecording({ callId, profileId: c.get("userId") });
        if (data?.id) {
          await Promise.resolve()
            .then(() => transcriptService.stopTrackTranscription({ callId, profileId: c.get("userId"), recordingId: data.id }))
            .catch(() => {}); // no linked capture (or already stopping) — nothing to do
        }
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error deteniendo la grabación."); }
    },
  );
  internal.get("/conversations/:conversationId/recordings", async (c) => {
    try {
      const conversationId = conversationIdSchema.parse(c.req.param("conversationId"));
      const data = await recordingService.listRecordings({ conversationId, profileId: await profileId(c) });
      return c.json({ data });
    } catch (error) { return handleError(c, error, "Error obteniendo grabaciones."); }
  });
  internal.get("/recordings", async (c) => {
    try {
      const cursor = c.req.query("cursor");
      const data = await recordingService.listAllRecordings({
        profileId: await profileId(c),
        companyId: c.get("companyId") ?? null,
        cursor: cursor ? recordingIdSchema.parse(cursor) : null,
        limit: c.req.query("limit"),
      });
      return c.json(data);
    } catch (error) { return handleError(c, error, "Error obteniendo grabaciones."); }
  });
  internal.get("/recordings/:recordingId/playback", async (c) => {
    try {
      const recordingId = recordingIdSchema.parse(c.req.param("recordingId"));
      const data = await recordingService.getRecordingPlayback({ recordingId, profileId: await profileId(c) });
      return c.json({ data });
    } catch (error) { return handleError(c, error, "Error preparando la reproducción."); }
  });
  internal.patch(
    "/recordings/:recordingId",
    requirePermission("chat.calls.record"),
    async (c) => {
      try {
        const recordingId = recordingIdSchema.parse(c.req.param("recordingId"));
        const body = await c.req.json().catch(() => ({}));
        const data = await recordingService.renameRecording({ recordingId, profileId: c.get("userId"), title: body?.title });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error renombrando la grabación."); }
    },
  );
  internal.delete(
    "/recordings/:recordingId",
    requirePermission("chat.calls.record"),
    async (c) => {
      try {
        const recordingId = recordingIdSchema.parse(c.req.param("recordingId"));
        await recordingService.deleteRecording({ recordingId, profileId: c.get("userId") });
        return c.json({ data: { id: recordingId } });
      } catch (error) { return handleError(c, error, "Error eliminando la grabación."); }
    },
  );

  // ---- transcripts (V1 — audio mezclado de una grabación existente) ----
  internal.post(
    "/:callId/transcript/request",
    requirePermission("chat.calls.transcript.request"),
    async (c) => {
      try {
        const callId = callIdSchema.parse(c.req.param("callId"));
        const profileId = c.get("userId");
        const body = await c.req.json().catch(() => ({}));
        const recordingId = body?.recordingId ? callIdSchema.parse(body.recordingId) : null;
        const language = typeof body?.language === "string" ? body.language : undefined;
        const data = await transcriptService.requestTranscript({ callId, recordingId, language, requestedByUserId: profileId, profileId });
        return c.json({ data }, data?.existing ? 200 : 201);
      } catch (error) { return handleError(c, error, "Error solicitando la transcripción."); }
    },
  );
  // ---- transcripts (V2 — captura por pista, identificación de hablantes) ----
  internal.post(
    "/:callId/transcript-tracks/start",
    requirePermission("chat.calls.transcript.request"),
    async (c) => {
      try {
        const callId = callIdSchema.parse(c.req.param("callId"));
        const profileId = c.get("userId");
        const data = await transcriptService.requestTrackTranscription({ callId, requestedByUserId: profileId, profileId });
        return c.json({ data }, 201);
      } catch (error) { return handleError(c, error, "Error iniciando la captura por pista."); }
    },
  );
  internal.post(
    "/:callId/transcript-tracks/stop",
    requirePermission("chat.calls.transcript.request"),
    async (c) => {
      try {
        const callId = callIdSchema.parse(c.req.param("callId"));
        const data = await transcriptService.stopTrackTranscription({ callId, profileId: c.get("userId") });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error deteniendo la captura por pista."); }
    },
  );
  // ---- transcription engine + company glossary (vocabulary the engine hears right) ----
  function requireCompany(c) {
    const companyId = c.get("companyId");
    if (!companyId) throw new TranscriptVocabularyError("Empresa no seleccionada.", 400);
    return companyId;
  }
  internal.get("/transcription/settings", requirePermission("chat.calls.transcript.request"), async (c) => {
    try {
      const companyId = requireCompany(c);
      const [settings, terms] = await Promise.all([vocabularyService.getSettings(companyId), vocabularyService.listTerms(companyId)]);
      return c.json({ data: { ...settings, terms } });
    } catch (error) { return handleError(c, error, "Error obteniendo la configuración de transcripción."); }
  });
  internal.put("/transcription/settings", requirePermission("chat.calls.transcript.manage"), async (c) => {
    try {
      const body = transcriptionSettingsSchema.parse(await c.req.json());
      const data = await vocabularyService.updateSettings({
        companyId: requireCompany(c), profileId: c.get("userId"), engine: body.engine, acknowledgeExternal: body.acknowledgeExternal === true,
      });
      return c.json({ data });
    } catch (error) { return handleError(c, error, "Error guardando la configuración de transcripción."); }
  });
  internal.post("/transcription/terms", requirePermission("chat.calls.transcript.request"), async (c) => {
    try {
      const body = transcriptionTermSchema.parse(await c.req.json());
      const data = await vocabularyService.addTerm({ companyId: requireCompany(c), term: body.term, heardAs: body.heardAs ?? "" });
      return c.json({ data }, 201);
    } catch (error) { return handleError(c, error, "Error guardando el término."); }
  });
  internal.delete("/transcription/terms/:termId", requirePermission("chat.calls.transcript.manage"), async (c) => {
    try {
      const termId = z.string().uuid().parse(c.req.param("termId"));
      await vocabularyService.removeTerm({ companyId: requireCompany(c), termId });
      return c.json({ data: { id: termId } });
    } catch (error) { return handleError(c, error, "Error eliminando el término."); }
  });
  internal.patch(
    "/transcripts/:transcriptId/segments/:segmentId",
    requirePermission("chat.calls.transcript.request"),
    async (c) => {
      try {
        const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
        const segmentId = z.string().uuid().parse(c.req.param("segmentId"));
        const body = segmentEditSchema.parse(await c.req.json());
        const data = await transcriptService.updateSegmentText({
          transcriptId, segmentId, text: body.text, revert: body.revert === true, profileId: c.get("userId"),
        });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error guardando el texto del segmento."); }
    },
  );
  internal.post(
    "/transcripts/:transcriptId/retry",
    requirePermission("chat.calls.transcript.request"),
    async (c) => {
      try {
        const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
        const data = await transcriptService.retryTranscript({ transcriptId, profileId: c.get("userId") });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error reintentando la transcripción."); }
    },
  );
  internal.post(
    "/transcripts/:transcriptId/regenerate",
    requirePermission("chat.calls.transcript.request"),
    async (c) => {
      try {
        const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
        const body = await c.req.json().catch(() => ({}));
        const data = await transcriptService.regenerateTranscript({
          transcriptId,
          profileId: c.get("userId"),
          language: typeof body?.language === "string" ? body.language : undefined,
        });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error regenerando la transcripción."); }
    },
  );
  internal.get("/conversations/:conversationId/transcripts", requirePermission("chat.conversations.read"), async (c) => {
    try {
      const conversationId = conversationIdSchema.parse(c.req.param("conversationId"));
      const data = await transcriptService.listTranscripts({ conversationId, profileId: await profileId(c), companyId: c.get("companyId") ?? null });
      return c.json({ data });
    } catch (error) { return handleError(c, error, "Error obteniendo transcripciones."); }
  });
  internal.get("/transcripts/:transcriptId", requirePermission("chat.conversations.read"), async (c) => {
    try {
      const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
      const data = await transcriptService.getTranscript({ transcriptId, profileId: await profileId(c), companyId: c.get("companyId") ?? null });
      return c.json({ data });
    } catch (error) { return handleError(c, error, "Error obteniendo la transcripción."); }
  });
  internal.delete(
    "/transcripts/:transcriptId",
    requirePermission("chat.calls.transcript.manage"),
    async (c) => {
      try {
        const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
        await transcriptService.deleteTranscript({ transcriptId, profileId: c.get("userId") });
        return c.json({ data: { id: transcriptId } });
      } catch (error) { return handleError(c, error, "Error eliminando la transcripción."); }
    },
  );
  internal.post(
    "/transcripts/:transcriptId/analyze",
    requirePermission("chat.calls.transcript.analyze"),
    async (c) => {
      try {
        const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
        const profileId = c.get("userId");
        // Same access bar as reading the transcript itself — reuse
        // getTranscript's own check by calling it first and discarding the
        // result, rather than duplicating it here.
        await transcriptService.getTranscript({ transcriptId, profileId });
        const data = await analysisService.analyzeTranscript({ transcriptId, profileId });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error analizando la transcripción."); }
    },
  );
  // The stored analysis, so every member sees what someone already generated
  // instead of re-running it. Confirming its proposals stays gated by
  // chat.calls.transcript.analyze on /commit-proposals.
  internal.get("/transcripts/:transcriptId/analysis", async (c) => {
    try {
      const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
      const actorId = await profileId(c);
      await transcriptService.getTranscript({ transcriptId, profileId: actorId });
      return c.json({ data: await analysisService.getAnalysis({ transcriptId, profileId: actorId }) });
    } catch (error) { return handleError(c, error, "Error obteniendo el análisis."); }
  });
  internal.get("/transcripts/:transcriptId/documents", async (c) => {
    try {
      const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
      await transcriptService.getTranscript({ transcriptId, profileId: await profileId(c) });
      return c.json({ data: await documentService.listDocuments({ transcriptId }) });
    } catch (error) { return handleError(c, error, "Error obteniendo los documentos."); }
  });
  internal.post(
    "/transcripts/:transcriptId/documents",
    requirePermission("chat.calls.transcript.analyze"),
    async (c) => {
      try {
        const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
        const profileId = c.get("userId");
        await transcriptService.getTranscript({ transcriptId, profileId });
        const { kind } = z.object({ kind: z.enum(["MINUTA", "RESUMEN"]) }).parse(await c.req.json());
        return c.json({ data: await documentService.startDocument({ transcriptId, kind, profileId }) }, 202);
      } catch (error) { return handleError(c, error, "Error generando el documento."); }
    },
  );
  internal.post(
    "/transcripts/:transcriptId/commit-proposals",
    requirePermission("chat.calls.transcript.analyze"),
    async (c) => {
      try {
        const transcriptId = transcriptIdSchema.parse(c.req.param("transcriptId"));
        const profileId = c.get("userId");
        await transcriptService.getTranscript({ transcriptId, profileId });
        const body = callTranscriptCommitProposalsSchema.parse(await c.req.json());
        const data = await analysisService.commitProposals({ transcriptId, profileId, ...body });
        return c.json({ data });
      } catch (error) { return handleError(c, error, "Error confirmando las propuestas."); }
    },
  );

  internal.get("/:id", async (c) => {
    try {
      const id = callIdSchema.parse(c.req.param("id"));
      return c.json({ data: await calls.getCall({ authUserId: c.get("authUserId"), callId: id }) });
    } catch (error) { return handleError(c, error, "Error obteniendo la llamada."); }
  });

  internal.post('/:callId/screen-token', async (c) => {
    try {
      const callId = callIdSchema.parse(c.req.param('callId'));
      return c.json({ data: await calls.getScreenShareToken({ authUserId: c.get('authUserId'), callId }) });
    } catch (error) { return handleError(c, error, 'No se pudo autorizar compartir pantalla.'); }
  });

  for (const [action, method] of [
    ["join", "joinCall"],
    ["decline", "declineCall"],
    ["leave", "leaveCall"],
    ["end", "endCall"],
  ]) {
    internal.post(`/:id/${action}`, async (c) => {
      try {
        const id = callIdSchema.parse(c.req.param("id"));
        // leave { soft: true }: sent while the page unloads (see leaveCall).
        const body = action === "leave" ? await c.req.json().catch(() => ({})) : {};
        const data = await calls[method]({ authUserId: c.get("authUserId"), callId: id, soft: body?.soft === true });
        return c.json({ data });
      } catch (error) { return handleError(c, error, `Error procesando la accion ${action}.`); }
    });
  }

  app.route("/calls", internal);
  return app;
}
