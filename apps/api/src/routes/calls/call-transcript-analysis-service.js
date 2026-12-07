// MirAI transcript analysis (Etapa 5, docs/TRANSCRIPTION_SPEC.md §7). Separate
// file from call-transcript-service.js on purpose — this is a distinct
// responsibility (calling Groq, signing/verifying a proof token, writing
// Task/CalendarEvent rows) with its own dependencies, same split principle
// CLAUDE.md already asks for elsewhere (e.g. chat-message-send-service.js
// next to chat-service.js).
import { signAiProof, verifyAiProof, AiProofTokenError } from "../../lib/ai-proof-token.js";
import { createAiRouter } from "../../services/ai/ai-router.js";
import { isAiAvailable } from "../../services/ai/ai-runtime.js";
import { resolveTokenBudget, digestMaxChars } from "./transcript-map-reduce.js";
import { sanitizePairs, applyPairsToSegments } from "./call-transcript-corrections.js";
import {
  resolveAvailableProposalModules,
  buildModulePromptAdditions,
  extractModuleProposals,
  commitModuleProposals,
} from "./transcript-proposal-registry.js";

const LOG_PREFIX = "[runly.calls/transcript-analysis]";

export class CallTranscriptAnalysisError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "CallTranscriptAnalysisError";
    this.status = status;
  }
}

function extractJsonObject(text) {
  if (typeof text !== "string") return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
}

// FIRST DRAFT — per docs/TRANSCRIPTION_SPEC.md §7.4, the real prompt needs
// iterating against real meeting transcripts, which cannot happen from this
// sandbox. This is a working starting point, not a calibrated final version:
// expect to revise the wording (and possibly add few-shot examples) once
// there is real usage to look at.
// `referenceDateIso` is interpolated per request (the real date the call
// happened, see analyzeTranscript) — without it, a spoken relative date
// ("nos vemos la proxima semana", "el lunes que viene") has no anchor to
// resolve against, and the model would correctly follow the "nunca inventes
// una fecha" rule below by omitting the event entirely. That produced exactly
// the bug reported in practice: a task got created from the same meeting, but
// no calendar event, even though a follow-up was clearly discussed — not a
// bug in commitProposals (createEvent works fine once given a real date, see
// call-transcript-analysis-service.test.js), but Groq never proposing one in
// the first place for lack of a reference point.
// `moduleAdditions`: extra instructions from transcript-proposal-registry.js
// for whichever modules are installed+enabled for this transcript's company
// (docs/superpowers/specs/2026-09-25-transcript-module-proposals-design.md)
// — appended as additional JSON keys to produce, never replacing the fixed
// base shape below. Empty string when no additional module applies (the
// original V1/Etapa-5 behavior, byte-for-byte).
function buildSystemPrompt(referenceDateIso, moduleAdditions = "", glossary = []) {
  const known = glossary.length ? ` Vocabulario conocido de esta empresa: ${glossary.join(", ")}.` : "";
  return [
    "Eres un asistente que analiza la transcripcion de una llamada o reunion de trabajo.",
    `Esta reunion ocurrio el ${referenceDateIso} (fecha y hora reales, con zona horaria). Usa esta fecha como referencia para resolver cualquier expresion relativa de tiempo mencionada en la transcripcion (ej. "manana", "la proxima semana", "el lunes que viene", "en quince dias") a una fecha absoluta ISO 8601 concreta.`,
    "Devuelve SOLO un objeto JSON (sin texto fuera del JSON) con esta forma exacta:",
    '{"summary": string, "decisions": string[], "actionItems": [{"text": string, "origin": "mentioned" | "suggested", "quote": string}], "proposedEvents": [{"title": string, "startsAt": string ISO 8601, "endsAt": string ISO 8601 opcional, "description": string opcional}], "corrections": [{"wrong": string, "right": string}]}',
    "summary: minuta breve en espanol, 3-6 oraciones, en tono neutral.",
    "decisions: acuerdos concretos ya tomados en la reunion, cada uno una oracion corta.",
    "actionItems: tareas pendientes que alguien debe hacer despues de la reunion, en infinitivo (ej. 'Enviar la propuesta al cliente'). origin \"mentioned\" solo si alguien la dijo en la reunion, y entonces quote copia exactamente, sin cambiar palabras, el fragmento de la transcripcion donde se dijo (maximo 200 caracteres). origin \"suggested\" para una sugerencia tuya que nadie dijo (maximo 3, quote vacio). Nunca presentes una sugerencia como mencionada.",
    "proposedEvents: cualquier proxima reunion, entrega o cita mencionada con una referencia de tiempo (absoluta o relativa a la fecha de esta reunion) que puedas resolver con la fecha de referencia de arriba. Si de verdad no se menciono ninguna referencia de tiempo, devuelve un arreglo vacio. Nunca inventes una fecha sin ninguna referencia en la transcripcion.",
    "Si la transcripcion no tiene contenido suficiente para alguna de estas listas, devuelve un arreglo vacio en vez de inventar contenido.",
    `corrections: errores evidentes del reconocimiento de voz que aparecen escritos tal cual en la transcripcion y que el contexto de la reunion permite corregir con seguridad: siglas, marcas, nombres propios y terminos tecnicos mal escuchados (ej. {"wrong": "Baglet", "right": "BACnet"}). "wrong" debe copiarse exactamente como aparece en la transcripcion, y ambos valores deben ser una palabra o frase corta, nunca una oracion. No corrijas estilo, gramatica ni palabras comunes, y si dudas no incluyas la correccion. Maximo 30; arreglo vacio si no hay.${known}`,
    moduleAdditions,
  ].join(" ").trim();
}

const plain = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ñ]+/g, " ").trim();

// Block E3: what was said vs what MirAI suggests. A "mentioned" item keeps its quote only when the quote really
// appears in the transcript (accents, case and punctuation ignored); otherwise it stays mentioned but unverified.
// At most 3 suggestions. -> [{ text, origin: "mentioned" | "suggested", quote: string | null, verified: boolean }]
export function classifyActionItems(items, transcriptText) {
  const haystack = ` ${plain(transcriptText)} `;
  let suggested = 0;
  return (Array.isArray(items) ? items : []).map((it) => {
    const text = String(it?.text ?? "").trim();
    if (!text) return null;
    if (it?.origin === "suggested") return (suggested += 1) > 3 ? null : { text, origin: "suggested", quote: null, verified: false };
    const quote = String(it?.quote ?? "").trim().slice(0, 240);
    const verified = plain(quote).length >= 8 && haystack.includes(` ${plain(quote)} `);
    return { text, origin: "mentioned", quote: verified ? quote : null, verified };
  }).filter(Boolean);
}

export function createCallTranscriptAnalysisService({
  prisma,
  tasksService,
  calendarService,
  env = process.env,
  fetchImpl = null,
  logAudit = null,
  documentService = null,
  vocabularyService = null,
}) {
  const aiRouter = createAiRouter({ env, fetchImpl });

  async function callGroq(transcriptText, referenceDateIso, moduleAdditions, glossary = [], companyId = null) {
    if (!isAiAvailable("transcript_analysis", env, companyId)) {
      throw new CallTranscriptAnalysisError("Analisis con IA no configurado.", 503);
    }
    const messages = [
      { role: "system", content: buildSystemPrompt(referenceDateIso, moduleAdditions, glossary) },
      { role: "user", content: transcriptText.slice(0, 60000) },
    ];
    let result;
    try {
      result = await aiRouter.runTask({
        task: "transcript_analysis", companyId, messages, jsonMode: true, reasoningEffort: "low", useMaxCompletionTokens: true, maxTokens: 2000,
        validateResponse: (msg) => Boolean(extractJsonObject(msg?.content)),
      });
    } catch (err) {
      throw new CallTranscriptAnalysisError(err.message ?? "El servicio de IA no respondio.", 502);
    }
    const obj = extractJsonObject(result.message?.content);
    if (!obj) throw new CallTranscriptAnalysisError("El servicio de IA no devolvio un JSON legible.");
    return { obj, model: result.model };
  }

  function normalizeDraft(obj, spokenText) {
    return {
      summary: String(obj.summary ?? ""),
      decisions: Array.isArray(obj.decisions) ? obj.decisions.map(String) : [],
      actionItems: classifyActionItems(obj.actionItems, spokenText),
      proposedEvents: Array.isArray(obj.proposedEvents)
        ? obj.proposedEvents
          .map((ev) => ({
            title: String(ev?.title ?? ""),
            startsAt: ev?.startsAt ?? null,
            endsAt: ev?.endsAt ?? null,
            description: ev?.description ?? null,
          }))
          .filter((ev) => ev.title && ev.startsAt)
        : [],
      corrections: Array.isArray(obj.corrections) ? obj.corrections : [],
    };
  }

  // SECURITY: neither this function nor commitProposals below checks
  // transcript access on its own (no assertMember call) — that check is
  // enforced exclusively by
  // the caller. Today the only sanctioned caller is
  // apps/api/src/routes/calls/index.js's /analyze and /commit-proposals
  // routes, which both call transcriptService.getTranscript(...) first and
  // discard the result purely for its access-check side effect. Any new
  // caller (a script, another route, a queue worker) MUST perform that same
  // check before invoking this service, or it will silently bypass
  // docs/TRANSCRIPTION_SPEC.md §5.1/§7.3's access rule.
  async function analyzeTranscript({ transcriptId, profileId }) {
    const transcript = await prisma.callTranscript.findUnique({
      where: { id: transcriptId },
      include: {
        segments: { orderBy: { startMs: "asc" } },
        // Real wall-clock date the meeting happened — see buildSystemPrompt's
        // comment for why this is required, not cosmetic.
        call: { select: { startedAt: true } },
      },
    });
    if (!transcript) throw new CallTranscriptAnalysisError("Transcripción no encontrada.", 404);
    if (transcript.status !== "READY") {
      throw new CallTranscriptAnalysisError("La transcripción todavía no está lista.", 409);
    }
    const segments = transcript.segments ?? [];
    if (!segments.length) throw new CallTranscriptAnalysisError("La transcripción no tiene contenido para analizar.", 422);

    const spokenText = segments
      .map((s) => (s.speakerLabel ? `${s.speakerLabel}: ${s.text}` : s.text))
      .join("\n");
    let transcriptText = spokenText;
    // A long meeting does not fit one Groq request (TPM limit): analyze the
    // condensed notes of the whole meeting instead of a truncated transcript.
    if (documentService && transcriptText.length > digestMaxChars(resolveTokenBudget(env))) {
      const digest = await documentService.getAnalysisDigest({ transcript: { ...transcript, segments }, profileId });
      if (!digest) {
        throw new CallTranscriptAnalysisError(
          "La transcripción es larga: se está preparando en segundo plano (puedes ver el avance en Minuta / Resumen). Vuelve a analizar en unos minutos.",
          409,
        );
      }
      transcriptText = `Notas condensadas de toda la reunion (con minutos de origen):\n${digest}`;
    }
    // call.startedAt is the ground truth; createdAt/now() are only fallbacks
    // for a transcript whose Call row somehow has no startedAt recorded.
    const referenceDateIso = (transcript.call?.startedAt ?? transcript.createdAt ?? new Date()).toISOString();

    // Tenancy gate (spec §19 point 1): resolved BEFORE building the prompt —
    // a module not installed+enabled for transcript.companyId never gets its
    // prompt fragment sent to Groq at all, so this company's data never even
    // implies that capability exists.
    const availableModules = await resolveAvailableProposalModules({ prisma, companyId: transcript.companyId });
    const moduleAdditions = buildModulePromptAdditions(availableModules);

    const glossary = vocabularyService
      ? await vocabularyService.promptTerms(transcript.companyId).catch(() => [])
      : [];
    const { obj, model } = await callGroq(transcriptText, referenceDateIso, moduleAdditions, glossary.slice(0, 40), transcript.companyId);
    // Quotes are checked against what was really said, never against the condensed notes of a long meeting.
    const draft = normalizeDraft(obj, spokenText);
    const moduleProposals = await extractModuleProposals({
      prisma, companyId: transcript.companyId, obj, availableModules,
    });

    const saved = await prisma.callTranscriptAnalysis.upsert({
      where: { transcriptId },
      create: {
        transcriptId,
        companyId: transcript.companyId,
        summary: draft.summary,
        decisions: draft.decisions,
        actionItems: draft.actionItems,
        proposedEvents: draft.proposedEvents,
        moduleProposals,
        model,
        generatedByUserId: profileId,
      },
      update: {
        summary: draft.summary,
        decisions: draft.decisions,
        actionItems: draft.actionItems,
        proposedEvents: draft.proposedEvents,
        moduleProposals,
        model,
        generatedByUserId: profileId,
        generatedAt: new Date(),
        committedAt: null,
      },
    });

    const proofToken = signAiProof({ transcriptId, companyId: transcript.companyId, actorId: profileId }, env);

    // Speech-recognition fixes proposed by the AI: only pairs whose "wrong" side
    // really appears in the transcript are applied, and each segment keeps its
    // original text. Failure here never fails the analysis itself.
    let appliedCorrections = [];
    try {
      const fixes = sanitizePairs(draft.corrections, segments.map((s) => s.text).join("\n"));
      const result = await applyPairsToSegments(prisma, transcriptId, fixes);
      appliedCorrections = result.applied;
      if (vocabularyService && appliedCorrections.length) {
        await vocabularyService.recordAiCorrections({ companyId: transcript.companyId, applied: appliedCorrections });
      }
    } catch (error) {
      console.warn(`${LOG_PREFIX} No se pudieron aplicar las correcciones propuestas:`, error?.message ?? error);
    }

    if (logAudit) {
      await logAudit({
        companyId: transcript.companyId,
        actorId: profileId,
        entityType: "CallTranscriptAnalysis",
        entityId: saved.id,
        action: "chat.call_transcript.analyze",
        after: { transcriptId, corrections: appliedCorrections.length },
      }).catch((error) => console.warn(`${LOG_PREFIX} No se pudo escribir el audit log:`, error?.message ?? error));
    }

    return { analysis: saved, proofToken, corrections: appliedCorrections };
  }

  // The stored analysis (null when none was generated yet), with a fresh
  // proofToken so another member can confirm its proposals without re-running
  // the AI. Same caller-side access check as analyzeTranscript.
  async function getAnalysis({ transcriptId, profileId }) {
    const analysis = await prisma.callTranscriptAnalysis.findUnique({ where: { transcriptId } });
    if (!analysis) return { analysis: null, proofToken: null };
    const proofToken = signAiProof({ transcriptId, companyId: analysis.companyId, actorId: profileId }, env);
    return { analysis, proofToken };
  }

  async function getDefaultStatusId(projectId) {
    // Same fallback chain as projects-recurring-service.js's defaultStatus
    // resolution: prefer the project's own isDefault status, fall back to
    // its first status by position.
    const defaultStatus = await prisma.taskStatus.findFirst({ where: { projectId, isDefault: true } })
      ?? await prisma.taskStatus.findFirst({ where: { projectId }, orderBy: { position: "asc" } });
    if (!defaultStatus) throw new CallTranscriptAnalysisError("El proyecto elegido no tiene un estado de tarea configurado.", 422);
    return defaultStatus.id;
  }

  // Mirrors requireProjectAccess's real authorization shape (see
  // projects-routes.js) since commitProposals calls tasksService.createTask
  // directly, bypassing that HTTP middleware entirely: tasksService's own
  // validateTargets only confirms the project *exists*, with no companyId or
  // membership check, so without this the transcript-analysis permission
  // alone would let a caller create a Task in any project in any company by
  // supplying an arbitrary projectId in acceptedActionItems.
  async function assertProjectAccess(projectId, profileId, companyId) {
    const project = await prisma.project.findFirst({
      where: { id: projectId },
      select: { id: true, companyId: true, ownerId: true },
    });
    if (!project || project.companyId !== companyId) {
      throw new CallTranscriptAnalysisError("Proyecto no encontrado.", 404);
    }
    if (project.ownerId === profileId) return;
    const member = await prisma.projectMember.findFirst({ where: { projectId, userId: profileId }, select: { role: true } });
    // Same minimum as the real task-creation route, requireProjectAccess('MEMBER')
    // in projects-routes.js — a project VIEWER can read but not create tasks
    // through the normal API, so this path must not let them do it either.
    const PROJECT_ROLE_RANK = { VIEWER: 1, MEMBER: 2, OWNER: 3 };
    if (!member || (PROJECT_ROLE_RANK[member.role] ?? 0) < PROJECT_ROLE_RANK.MEMBER) {
      throw new CallTranscriptAnalysisError("No tienes acceso suficiente en ese proyecto.", 403);
    }
  }

  // Known V1 limitations (not implemented in this pass, no hecho a proposito):
  // - No idempotency/dedup guard against double-submitting the same accepted
  //   items — would need tracking committed indices, not just the resulting
  //   row IDs, which is a real schema/design question left for a follow-up.
  // - No shared Groq-JSON-client extraction with ai-import-extraction.js's
  //   near-identical callGroqText — pre-existing duplication pattern in this
  //   codebase, not a regression introduced here.
  async function commitProposals({ transcriptId, profileId, proofToken, acceptedActionItems, acceptedEvents, acceptedModuleProposals }) {
    const transcript = await prisma.callTranscript.findUnique({ where: { id: transcriptId } });
    if (!transcript) throw new CallTranscriptAnalysisError("Transcripción no encontrada.", 404);
    const analysis = await prisma.callTranscriptAnalysis.findUnique({ where: { transcriptId } });
    if (!analysis) throw new CallTranscriptAnalysisError("No hay un análisis pendiente para esta transcripción.", 409);

    let proof;
    try {
      proof = verifyAiProof(proofToken, env);
    } catch (err) {
      if (err instanceof AiProofTokenError) throw new CallTranscriptAnalysisError(err.message, 409);
      throw err;
    }
    if (proof.transcriptId !== transcriptId || proof.companyId !== transcript.companyId) {
      throw new CallTranscriptAnalysisError("El token de prueba no corresponde a esta transcripción.", 409);
    }

    const createdTasks = [];
    const skippedActionItems = []; // { index, reason }
    for (const item of acceptedActionItems ?? []) {
      const source = analysis.actionItems?.[item.index];
      if (!source) {
        skippedActionItems.push({ index: item.index, reason: "No existe una propuesta con ese indice." });
        continue;
      }
      try {
        await assertProjectAccess(item.projectId, profileId, transcript.companyId);
        const statusId = await getDefaultStatusId(item.projectId);
        const task = await tasksService.createTask(item.projectId, profileId, {
          title: source.text,
          assigneeId: item.assigneeUserId ?? null,
          dueDate: item.dueDate ?? null,
          statusId,
        });
        createdTasks.push(task);
      } catch (err) {
        skippedActionItems.push({ index: item.index, reason: err?.message ?? String(err) });
      }
    }

    const createdEvents = [];
    const skippedEvents = []; // { index, reason }
    for (const item of acceptedEvents ?? []) {
      const source = analysis.proposedEvents?.[item.index];
      if (!source) {
        skippedEvents.push({ index: item.index, reason: "No existe una propuesta con ese indice." });
        continue;
      }
      try {
        const event = await calendarService.createEvent(profileId, {
          calendarId: item.calendarId,
          title: source.title,
          description: source.description ?? null,
          startAt: source.startsAt,
          endAt: source.endsAt ?? null,
          sourceModule: "runly.chat",
          sourceEntityId: transcriptId,
        }, transcript.companyId);
        createdEvents.push(event);
      } catch (err) {
        skippedEvents.push({ index: item.index, reason: err?.message ?? String(err) });
      }
    }

    // Module proposals (contacts today, spec §28 lists future modules) —
    // dispatched through the registry so this function never imports a
    // specific module's service directly.
    const { createdModuleRecords, skippedModuleProposals, committedIdsByModule } = await commitModuleProposals({
      prisma, profileId, companyId: transcript.companyId,
      moduleProposals: analysis.moduleProposals, acceptedModuleProposals,
    });
    const mergedModuleProposals = { ...(analysis.moduleProposals ?? {}) };
    for (const [moduleKey, newIds] of Object.entries(committedIdsByModule)) {
      const bucket = mergedModuleProposals[moduleKey] ?? { proposed: [], committedIds: [] };
      mergedModuleProposals[moduleKey] = { ...bucket, committedIds: [...(bucket.committedIds ?? []), ...newIds] };
    }

    const updated = await prisma.callTranscriptAnalysis.update({
      where: { transcriptId },
      data: {
        committedTaskIds: [...(analysis.committedTaskIds ?? []), ...createdTasks.map((t) => t.id)],
        committedEventIds: [...(analysis.committedEventIds ?? []), ...createdEvents.map((e) => e.id)],
        moduleProposals: mergedModuleProposals,
        committedAt: new Date(),
      },
    });

    if (logAudit) {
      await logAudit({
        companyId: transcript.companyId,
        actorId: profileId,
        entityType: "CallTranscriptAnalysis",
        entityId: analysis.id,
        action: "chat.call_transcript.commit_proposals",
        after: {
          taskIds: createdTasks.map((t) => t.id),
          eventIds: createdEvents.map((e) => e.id),
          moduleRecordIds: createdModuleRecords.map((r) => ({ moduleKey: r.moduleKey, recordId: r.recordId })),
        },
      }).catch((error) => console.warn(`${LOG_PREFIX} No se pudo escribir el audit log:`, error?.message ?? error));
    }

    return {
      analysis: updated, createdTasks, createdEvents, skippedActionItems, skippedEvents,
      createdModuleRecords, skippedModuleProposals,
    };
  }

  return { analyzeTranscript, getAnalysis, commitProposals };
}
