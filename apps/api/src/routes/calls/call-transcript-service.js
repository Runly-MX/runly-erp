import { EgressClient, RoomServiceClient, DirectFileOutput, S3Upload, TrackSource, TrackType } from "livekit-server-sdk";
import { readLiveKitConfig } from "./call-service.js";

// Transcripcion de llamadas. Ver docs/TRANSCRIPTION_SPEC.md para el diseno
// completo.
//
// V1 (Alternativa A, audio mezclado): este servicio NO habla con LiveKit ni
// Egress — el trabajo pesado (faster-whisper) corre en un contenedor Python
// separado (runly-transcriber) que sondea Postgres directamente con su
// propia credencial de minimo privilegio y escribe los resultados. Este
// servicio (lado Node/API) es responsable de:
//   - crear la fila PENDING cuando un usuario autorizado lo solicita,
//   - controlar el acceso de lectura/borrado,
//   - la logica de negocio que el worker Python no debe conocer: la
//     retencion configurada (InstanceConfig) y el mensaje de sistema en el
//     chat cuando la transcripcion queda lista (mismo principio que el resto
//     de runly.calls: Hono es la unica autoridad de negocio).
//
// El propio contenedor Python transiciona PENDING -> PROCESSING -> READY|FAILED
// directamente en la tabla call_transcript (arrendamiento/lease, ver spec
// §5.6) — este servicio nunca escribe esos tres estados intermedios para una
// transcripcion V1, solo crea la fila PENDING inicial y hace el trabajo de
// "finalizacion" una vez que ve un READY (fijar expires_at + publicar el
// mensaje de sistema).
//
// V2 (Alternativa B, pistas por participante — spec §0.2/§2.2): a diferencia
// de V1, aqui este servicio SI habla con LiveKit Egress directamente, igual
// que call-recording-service.js — captura audio por participante via
// EgressClient.startTrackEgress mientras la llamada sigue en curso (no
// depende de ninguna CallRecording). Estado nuevo a nivel de CallTranscript,
// 'CAPTURING', anterior a 'PENDING': mientras las pistas siguen grabandose o
// terminando de subirse, la fila no es reclamable por el worker Python. Solo
// cuando CADA CallTranscriptTrack asociado llega a un estado terminal
// (READY|FAILED) este servicio promueve la fila a 'PENDING' (si al menos una
// pista quedo READY) o directamente a 'FAILED' (si ninguna lo logro) —
// exactamente el mismo tipo de reconciliacion por sondeo que ya usa
// call-recording-service.js contra LiveKit, nunca un webhook.

const DEFAULT_RETENTION_DAYS = 365; // decisión de producto confirmada 2026-09-24 — ver docs/TRANSCRIPTION_OPEN_QUESTIONS.md §6
const RETENTION_CONFIG_KEY = "transcription.retentionDays";
const LOG_PREFIX = "[runly.calls/transcript]";
const RECORDING_BUCKET = "runly-chat"; // mismo bucket que grabaciones/adjuntos — call-recording-service.js
const EGRESS_REQUEST_TIMEOUT_S = 45;
const TRACK_ACTIVE_STATUSES = ["STARTING", "ACTIVE", "PROCESSING"];

export class CallTranscriptError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "CallTranscriptError";
    this.status = status;
  }
}

function s3Config(env) {
  return {
    endpoint: String(env.SUPABASE_S3_ENDPOINT ?? "").trim(),
    accessKey: String(env.SUPABASE_S3_ACCESS_KEY_ID ?? "").trim(),
    secret: String(env.SUPABASE_S3_SECRET_ACCESS_KEY ?? "").trim(),
    region: String(env.SUPABASE_S3_REGION ?? "us-east-1").trim(),
  };
}

// LiveKit reports egress durations in nanoseconds (same convention already
// confirmed against production for room-composite recordings, see
// call-recording-service.js's nsToMs — not independently re-verified here for
// track egress specifically, since that verification requires a real call,
// spec §9 risk 4).
function nsToMs(ns) {
  if (ns == null) return null;
  return Math.round(Number(ns) / 1_000_000);
}

// "auto"/empty -> null (Whisper auto-detects); otherwise a short ISO 639-1 code.
export function normalizeLanguage(value) {
  const code = String(value ?? "").trim().toLowerCase();
  if (!code || code === "auto") return null;
  return /^[a-z]{2,3}$/.test(code) ? code : null;
}

export function createCallTranscriptService({
  prisma,
  supabaseAdmin = null, // unused today (no Storage objects for V1 text-only transcripts), kept for parity/future use
  onTranscriptReady = null,
  logAudit = null, // async ({ companyId, actorId, entityType, entityId, action, after }) => void
  now = () => new Date(),
  env = process.env,
  EgressClientImpl = EgressClient,
  RoomServiceClientImpl = RoomServiceClient,
  callService = null, // needed for V2 only: getLiveCallOrThrow (a live call, not just any call row)
  vocabularyService = null, // engine choice + company glossary; absent -> local engine, no vocabulary hint
}) {
  // Default speech language for new transcripts ("auto" = let Whisper detect).
  function defaultLanguage() {
    return normalizeLanguage(env.CALL_TRANSCRIPT_LANGUAGE ?? "es");
  }

  // Engine + Whisper vocabulary hint stored on the row for runly-transcriber.
  async function requestContext(companyId, call) {
    if (!vocabularyService) return { requestedEngine: "LOCAL", vocabularyPrompt: null };
    return vocabularyService.resolveRequestContext({ companyId, call });
  }

  function liveKit() {
    return readLiveKitConfig(env);
  }

  // Same "class or already-constructed fake" duality as
  // call-recording-service.js's egressClient(), so tests can inject a fake
  // client without this service constructing a real one against it.
  function egressClient() {
    const c = liveKit();
    return typeof EgressClientImpl === "function"
      // The SDK aborts a request after 10s by default; starting an egress while
      // the composite recording (headless Chrome, 1080p) spins up on a small
      // host routinely takes longer, so the capture failed with "aborted due
      // to timeout" even though LiveKit was still starting it.
      ? new EgressClientImpl(c.internalUrl, c.apiKey, c.apiSecret, { requestTimeout: EGRESS_REQUEST_TIMEOUT_S })
      : EgressClientImpl;
  }

  function roomServiceClient() {
    const c = liveKit();
    return typeof RoomServiceClientImpl === "function"
      ? new RoomServiceClientImpl(c.internalUrl, c.apiKey, c.apiSecret)
      : RoomServiceClientImpl;
  }

  // recordings/transcripts/... (not recordings/...) keeps V2 track audio in
  // its own namespace, never colliding with a CallRecording's HLS segments
  // even though both live in the same bucket.
  // Keyed by transcript + track sid + offset: a reconnect publishes a new
  // track, and a retry of the same track (or a start that timed out on our side
  // but really ran in LiveKit) must never overwrite another attempt's file,
  // which sits on a different timeline.
  function trackObjectKey(conversationId, callId, transcriptId, livekitIdentity, trackSid, offsetMs) {
    return `recordings/transcripts/${conversationId}/${callId}/${transcriptId}/track_${livekitIdentity}_${trackSid}_${offsetMs}.ogg`;
  }
  // Rows created before track_sid existed stored no objectKey up front.
  function legacyTrackObjectKey(conversationId, callId, livekitIdentity) {
    return `recordings/transcripts/${conversationId}/${callId}/track_${livekitIdentity}.ogg`;
  }
  // Same shape as call-recording-service.js's assertMember — the caller must
  // be an active member of the conversation. Deliberately raw SQL against
  // chat_conversation_members/chat_conversations (raw-SQL-managed tables),
  // same convention as the rest of runly.calls.
  async function assertMember(conversationId, profileId) {
    const rows = await prisma.$queryRaw`
      SELECT m.id FROM chat_conversation_members m
      JOIN chat_conversations c ON c.id = m.conversation_id
      WHERE m.conversation_id = ${conversationId} AND m.user_id = ${profileId}
        AND m.left_at IS NULL AND c.deleted_at IS NULL
      LIMIT 1
    `;
    if (!rows.length) throw new CallTranscriptError("Conversación no encontrada.", 404);
  }

  // Read access is conversation membership (product decision 2026-10-29,
  // replacing the stricter participant-or-requester rule of
  // docs/TRANSCRIPTION_SPEC.md §5.1): once someone transcribes a call, every
  // current member of the conversation — including people who joined it
  // later — sees the transcript and the documents/reports built from it,
  // same as the call's recordings.

  // `recordingId` pins the exact recording (a call can have several); without
  // it, the call's latest READY recording is used. One transcript per
  // recording: an existing one is returned as-is (it's only rebuilt through
  // regenerateTranscript, to avoid paying for the work twice).
  async function requestTranscript({ callId, recordingId = null, language, requestedByUserId, profileId }) {
    const call = await prisma.call.findUnique({ where: { id: callId } });
    if (!call) throw new CallTranscriptError("Llamada no encontrada.", 404);
    await assertMember(call.conversationId, profileId);

    // V1 (Alternativa A): depende de que exista una grabacion ya lista. Esta
    // es una limitacion conocida y documentada (spec §0.1), resuelta en V2
    // con captura por pista independiente de la grabacion de video.
    const recording = await prisma.callRecording.findFirst({
      where: { callId, status: "READY", ...(recordingId ? { id: recordingId } : {}) },
      orderBy: { startedAt: "desc" },
    });
    if (!recording) {
      throw new CallTranscriptError(
        "Esta llamada no tiene una grabación lista para transcribir. Graba la llamada primero.",
        422,
      );
    }

    const existing = await prisma.callTranscript.findFirst({
      // A legacy transcript with no recordingId belongs to this call's latest recording.
      where: {
        status: { not: "FAILED" },
        OR: [{ recordingId: recording.id }, ...(recordingId ? [] : [{ callId, recordingId: null }])],
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return { id: existing.id, status: existing.status, existing: true };

    // chat_conversations is a raw-SQL-managed table — company_id lives there,
    // not on Call itself (Call.conversationId carries no Prisma FK, same
    // pattern as every other runly.calls model).
    const convRows = await prisma.$queryRaw`
      SELECT company_id FROM chat_conversations WHERE id = ${call.conversationId} LIMIT 1
    `;
    const companyId = convRows[0]?.company_id;
    if (!companyId) throw new CallTranscriptError("Conversación no encontrada.", 404);

    const context = await requestContext(companyId, call);
    const record = await prisma.callTranscript.create({
      data: {
        callId,
        conversationId: call.conversationId,
        companyId,
        recordingId: recording.id,
        sourceKind: "MIXED",
        status: "PENDING",
        requestedByUserId,
        requestedLanguage: language === undefined ? defaultLanguage() : normalizeLanguage(language),
        ...context,
      },
    });

    if (logAudit) {
      await logAudit({
        companyId,
        actorId: requestedByUserId,
        entityType: "CallTranscript",
        entityId: record.id,
        action: "chat.call_transcript.request",
        after: { id: record.id, callId, recordingId: recording.id },
      }).catch((error) => console.warn(`${LOG_PREFIX} No se pudo escribir el audit log:`, error?.message ?? error));
    }

    return { id: record.id, status: record.status };
  }

  // V2 (Alternativa B) — captura audio por participante mientras la llamada
  // SIGUE en curso (a diferencia de requestTranscript, que exige que la
  // llamada ya haya terminado y tenga una CallRecording READY). Analogo a
  // call-recording-service.js's startRecording, pero disparando N trabajos de
  // egress (uno por participante con microfono publicado) en vez de uno solo.
  // Lists the room's participants that currently publish a microphone track.
  async function listSpeakers(livekitRoomName) {
    const participants = await roomServiceClient().listParticipants(livekitRoomName);
    return (participants ?? [])
      .map((p) => {
        const audio = (p.tracks ?? []).filter((t) => t.type === TrackType.AUDIO);
        // A screen share with sound also publishes an AUDIO track; the source
        // may be missing (old clients), so only that one is ruled out.
        const audioTrack = audio.find((t) => t.source === TrackSource.MICROPHONE)
          ?? audio.find((t) => t.source !== TrackSource.SCREEN_SHARE_AUDIO);
        return { identity: p.identity, audioTrack };
      })
      .filter((p) => p.audioTrack);
  }

  // Starts one track egress per microphone track not yet captured for this
  // transcript and returns how many started. Shared by the initial request
  // and by the reconcile sweep, which picks up participants who joined,
  // turned their mic on, or reconnected (a reconnect publishes a new track
  // sid) after capture began. Each track records its offset from the capture
  // start so the worker can place its segments on the call's timeline.
  // A FAILED row is retried in place (one row per transcript + track sid).
  async function startTrackEgresses({ call, transcript, speakers, existingTracks = [] }) {
    const capturedSids = new Set(existingTracks.filter((t) => t.status !== "FAILED").map((t) => t.trackSid).filter(Boolean));
    const failedBySid = new Map(existingTracks.filter((t) => t.status === "FAILED" && t.trackSid).map((t) => [t.trackSid, t]));
    // Rows from before track_sid existed: treat their identity as captured
    // while still active, so an in-flight capture is not duplicated.
    const legacyActive = new Set(existingTracks
      .filter((t) => !t.trackSid && TRACK_ACTIVE_STATUSES.includes(t.status))
      .map((t) => t.livekitIdentity));
    const pending = speakers.filter((s) => !capturedSids.has(s.audioTrack.sid) && !legacyActive.has(s.identity));
    if (!pending.length) return { started: 0, error: null };
    const transcriptId = transcript.id;
    const offsetMs = Math.max(0, now().getTime() - new Date(transcript.createdAt ?? now()).getTime());

    // Resolve each LiveKit identity to a real person (CallParticipant.userId
    // or CallGuest.id) BEFORE starting any egress — spec §1.2 goal 8, no
    // segment is ever attributed via voice recognition, only via this known
    // identity mapping.
    const identities = pending.map((p) => p.identity);
    const [callParticipants, callGuests] = await Promise.all([
      prisma.callParticipant.findMany({ where: { callId: call.id, livekitIdentity: { in: identities } } }),
      prisma.callGuest.findMany({ where: { callId: call.id, livekitIdentity: { in: identities } } }),
    ]);
    const userIdByIdentity = new Map(callParticipants.map((p) => [p.livekitIdentity, p.userId]));
    const guestIdByIdentity = new Map(callGuests.map((g) => [g.livekitIdentity, g.id]));

    const client = egressClient();
    const s3 = s3Config(env);
    let started = 0;
    let lastError = null;
    for (const speaker of pending) {
      const speakerUserId = userIdByIdentity.get(speaker.identity) ?? null;
      const speakerGuestId = guestIdByIdentity.get(speaker.identity) ?? null;
      if (!speakerUserId && !speakerGuestId) {
        // A LiveKit identity with no matching CallParticipant/CallGuest row
        // (e.g. a screen-share pseudo-identity) — skip it rather than
        // capturing an audio track no one could ever attribute to a person.
        continue;
      }
      const trackSid = speaker.audioTrack.sid;
      const objectKey = trackObjectKey(call.conversationId, call.id, transcriptId, speaker.identity, trackSid, offsetMs);
      const failed = failedBySid.get(trackSid);
      const base = { transcriptId, livekitIdentity: speaker.identity, trackSid, offsetMs, speakerUserId, speakerGuestId };
      const save = (data) => (failed
        ? prisma.callTranscriptTrack.update({ where: { id: failed.id }, data })
        : prisma.callTranscriptTrack.create({ data: { ...base, ...data } }));
      // One participant failing must not abort capture for the rest.
      let info;
      try {
        info = await client.startTrackEgress(
          call.livekitRoomName,
          new DirectFileOutput({
            filepath: objectKey,
            output: { case: "s3", value: new S3Upload({ ...s3, bucket: RECORDING_BUCKET, forcePathStyle: true }) },
          }),
          trackSid,
        );
      } catch (error) {
        lastError = String(error?.message ?? error);
        console.warn(`${LOG_PREFIX} No se pudo iniciar egress de pista:`, call.id, speaker.identity, lastError);
        // Persisted so the missing speaker can be reported. egressId is NOT NULL.
        const failureReason = lastError.slice(0, 500);
        try {
          await save(failed ? { failureReason } : { egressId: "", objectKey: null, status: "FAILED", failureReason, completedAt: now() });
        } catch (dbError) {
          console.warn(`${LOG_PREFIX} No se pudo registrar la pista fallida:`, call.id, speaker.identity, dbError?.message ?? dbError);
        }
        continue;
      }
      try {
        await save({
          egressId: info.egressId,
          offsetMs,
          objectKey,
          status: "ACTIVE",
          ...(failed ? { failureReason: null, completedAt: null, durationMs: null } : {}),
        });
        started += 1;
      } catch (error) {
        // The egress did start, so no FAILED row: the next sweep tries again.
        lastError = String(error?.message ?? error);
        console.warn(`${LOG_PREFIX} No se pudo guardar la pista iniciada:`, call.id, speaker.identity, lastError);
      }
    }
    return { started, error: lastError };
  }

  function egressFailureReason(error) {
    return `LiveKit Egress no aceptó la captura por participante: ${error}`.slice(0, 500);
  }

  // recordingId (optional): links the capture to the CallRecording started
  // alongside it, so the recordings gallery shows this speaker-attributed
  // transcript for that recording instead of offering the mixed-audio one.
  async function requestTrackTranscription({ callId, requestedByUserId, profileId, recordingId = null }) {
    if (!callService?.getLiveCallOrThrow) throw new CallTranscriptError("No disponible.", 500);
    const call = await callService.getLiveCallOrThrow(callId); // 409 si la llamada no esta RINGING/ACTIVE
    await assertMember(call.conversationId, profileId);

    const existing = await prisma.callTranscript.findFirst({
      where: { callId, status: { in: ["CAPTURING", "PENDING", "PROCESSING"] } },
    });
    if (existing) throw new CallTranscriptError("Ya hay una transcripción en curso para esta llamada.", 409);

    const convRows = await prisma.$queryRaw`
      SELECT company_id FROM chat_conversations WHERE id = ${call.conversationId} LIMIT 1
    `;
    const companyId = convRows[0]?.company_id;
    if (!companyId) throw new CallTranscriptError("Conversación no encontrada.", 404);

    let speakers;
    try {
      speakers = await listSpeakers(call.livekitRoomName);
    } catch (error) {
      console.warn(`${LOG_PREFIX} No se pudo listar los participantes de la sala:`, callId, error?.message ?? error);
      throw new CallTranscriptError("No se pudo iniciar la captura por pista.", 500);
    }
    if (!speakers.length) {
      throw new CallTranscriptError("No hay participantes con micrófono activo en esta llamada.", 422);
    }

    const context = await requestContext(companyId, call);
    const record = await prisma.callTranscript.create({
      data: {
        callId,
        conversationId: call.conversationId,
        companyId,
        recordingId,
        sourceKind: "PER_TRACK",
        status: "CAPTURING",
        requestedByUserId,
        requestedLanguage: defaultLanguage(),
        ...context,
      },
    });

    const { started, error: startError } = await startTrackEgresses({ call, transcript: record, speakers });

    // Egress commonly rejects the first attempt when it starts together with
    // a room-composite recording (CPU admission while Chrome spins up). The
    // row stays CAPTURING and the reconcile sweep retries every 30s; the
    // error is kept on the row so a persistent rejection is visible.
    if (!started && startError) {
      await prisma.callTranscript.update({ where: { id: record.id }, data: { failureReason: egressFailureReason(startError) } });
    }

    if (logAudit) {
      await logAudit({
        companyId,
        actorId: requestedByUserId,
        entityType: "CallTranscript",
        entityId: record.id,
        action: "chat.call_transcript.request",
        after: { id: record.id, callId, sourceKind: "PER_TRACK", tracksStarted: started },
      }).catch((error) => console.warn(`${LOG_PREFIX} No se pudo escribir el audit log:`, error?.message ?? error));
    }

    return { id: record.id, status: record.status, tracksStarted: started };
  }

  // Explicit stop (host clicks "Detener" — same shape as
  // call-recording-service.js's stopRecording). Also reachable implicitly via
  // reconcileActiveTranscriptTracks() if the call ends before anyone stops it
  // manually. Does not itself mark anything READY/FAILED — that only happens
  // once LiveKit actually reports each egress as complete, which this
  // function does not wait for.
  // recordingId (optional): only stop the capture linked to that recording —
  // used when a recording stops, so a capture started on its own is untouched.
  async function stopTrackTranscription({ callId, profileId, recordingId = undefined }) {
    const transcript = await prisma.callTranscript.findFirst({
      where: { callId, sourceKind: "PER_TRACK", status: "CAPTURING", ...(recordingId ? { recordingId } : {}) },
    });
    if (!transcript) throw new CallTranscriptError("No hay una captura de pistas en curso para esta llamada.", 404);
    await assertMember(transcript.conversationId, profileId);

    const activeTracks = await prisma.callTranscriptTrack.findMany({
      where: { transcriptId: transcript.id, status: { in: ["STARTING", "ACTIVE"] } },
    });
    const client = egressClient();
    for (const track of activeTracks) {
      try {
        await client.stopEgress(track.egressId);
      } catch (error) {
        console.warn(`${LOG_PREFIX} No se pudo detener el egress de una pista (se reintentará):`, track.id, error?.message ?? error);
      }
    }
    if (activeTracks.length) {
      await prisma.callTranscriptTrack.updateMany({
        where: { id: { in: activeTracks.map((t) => t.id) } },
        data: { status: "PROCESSING" },
      });
    }
    await prisma.callTranscript.update({ where: { id: transcript.id }, data: { captureStoppedAt: now() } });
    return { id: transcript.id, status: transcript.status };
  }

  // Periodic sweep (wired alongside reconcileActiveRecordings) — reconciles
  // every CAPTURING transcript's tracks against LiveKit's actual Egress
  // state, and promotes the transcript itself to PENDING (handing it to the
  // Python worker) once every one of its tracks reaches a terminal state.
  // Same "poll, never trust a webhook" pattern as reconcileActiveRecordings.
  async function reconcileActiveTranscriptTracks() {
    const capturing = await prisma.callTranscript.findMany({
      where: { status: "CAPTURING", sourceKind: "PER_TRACK" },
      include: { tracks: true },
    });
    if (!capturing.length) return;

    const client = egressClient();

    for (const transcript of capturing) {
      try {
        // The call ended without anyone explicitly stopping capture (e.g.
        // everyone just hung up) — force-stop any still-active track, same
        // principle as reconcileActiveRecordings' orphan handling.
        let liveCall = null;
        if (callService?.getLiveCallOrThrow) {
          try { liveCall = await callService.getLiveCallOrThrow(transcript.callId); }
          catch { liveCall = null; }
        }
        // An empty meeting kept open for rejoins ends the capture like a hang-up.
        if (liveCall && callService?.isCallEmpty && await callService.isCallEmpty(transcript.callId)) liveCall = null;
        const callStillLive = Boolean(liveCall);
        // Capture still open: pick up anyone who joined, turned their mic on
        // or reconnected (new track sid) since the last sweep.
        if (callStillLive && !transcript.captureStoppedAt) {
          try {
            const speakers = await listSpeakers(liveCall.livekitRoomName);
            const { started: added, error: addError } = await startTrackEgresses({ call: liveCall, transcript, speakers, existingTracks: transcript.tracks });
            if (added || addError) transcript.tracks = await prisma.callTranscriptTrack.findMany({ where: { transcriptId: transcript.id } });
            if (addError) {
              await prisma.callTranscript.update({ where: { id: transcript.id }, data: { failureReason: egressFailureReason(addError) } });
              transcript.failureReason = egressFailureReason(addError);
            } else if (added && transcript.failureReason) {
              await prisma.callTranscript.update({ where: { id: transcript.id }, data: { failureReason: null } });
              transcript.failureReason = null;
            }
          } catch (error) {
            console.warn(`${LOG_PREFIX} No se pudo revisar participantes nuevos (se reintentará):`, transcript.id, error?.message ?? error);
          }
        }
        if (!callStillLive && !transcript.captureStoppedAt) {
          await prisma.callTranscript.update({ where: { id: transcript.id }, data: { captureStoppedAt: now() } });
          transcript.captureStoppedAt = now();
        }
        if (!callStillLive) {
          const stillActive = transcript.tracks.filter((t) => ["STARTING", "ACTIVE"].includes(t.status));
          for (const track of stillActive) {
            try { await client.stopEgress(track.egressId); }
            catch (error) { console.warn(`${LOG_PREFIX} No se pudo forzar el detenimiento del egress de una pista (se reintentará):`, track.id, error?.message ?? error); }
          }
          if (stillActive.length) {
            await prisma.callTranscriptTrack.updateMany({
              where: { id: { in: stillActive.map((t) => t.id) } },
              data: { status: "PROCESSING" },
            });
          }
        }

        const pending = transcript.tracks.filter((t) => TRACK_ACTIVE_STATUSES.includes(t.status));
        for (const track of pending) {
          if (!track.egressId) continue;
          let infos;
          try {
            infos = await client.listEgress({ egressId: track.egressId });
          } catch (error) {
            console.warn(`${LOG_PREFIX} No se pudo consultar el estado del egress de una pista (se reintentará):`, track.id, error?.message ?? error);
            continue;
          }
          const info = (infos ?? [])[0];
          if (!info) continue; // LiveKit no lo ha reportado todavia en este sondeo

          const file = info.fileResults?.[0];
          // LIMIT_REACHED is terminal too: usable only if it left a file.
          if (info.status === 3 /* EGRESS_COMPLETE */ || (info.status === 6 /* EGRESS_LIMIT_REACHED */ && file)) {
            await prisma.callTranscriptTrack.update({
              where: { id: track.id },
              data: {
                status: "READY",
                objectKey: track.objectKey ?? legacyTrackObjectKey(transcript.conversationId, transcript.callId, track.livekitIdentity),
                durationMs: nsToMs(file?.duration),
                completedAt: now(),
              },
            });
          } else if ([4, 5, 6].includes(info.status) /* FAILED, ABORTED, LIMIT_REACHED without a file */) {
            await prisma.callTranscriptTrack.update({
              where: { id: track.id },
              data: { status: "FAILED", failureReason: info.error || "La captura de esta pista no se pudo completar.", completedAt: now() },
            });
          } else if (track.status === "PROCESSING") {
            try { await client.stopEgress(track.egressId); }
            catch (error) { console.warn(`${LOG_PREFIX} Reintento de detener una pista atascada en PROCESSING falló:`, track.id, error?.message ?? error); }
          }
        }

        // Hand off to the Python worker only once capture is closed AND every
        // track is terminal. While capture is open, all tracks can be terminal
        // just because everyone dropped at once — they may still reconnect.
        const refreshed = await prisma.callTranscriptTrack.findMany({ where: { transcriptId: transcript.id } });
        if (!refreshed.length && transcript.captureStoppedAt) {
          // Egress never accepted a single track during the whole capture.
          await prisma.callTranscript.update({
            where: { id: transcript.id },
            data: {
              status: "FAILED",
              failureReason: transcript.failureReason || "No se pudo capturar el audio de ningún participante.",
              completedAt: now(),
            },
          });
          continue;
        }
        const allTerminal = refreshed.length > 0 && refreshed.every((t) => t.status === "READY" || t.status === "FAILED");
        if (allTerminal && transcript.captureStoppedAt) {
          const anyReady = refreshed.some((t) => t.status === "READY");
          await prisma.callTranscript.update({
            where: { id: transcript.id },
            data: anyReady
              ? { status: "PENDING" }
              : { status: "FAILED", failureReason: transcript.failureReason || "Ninguna pista de audio se pudo capturar.", completedAt: now() },
          });
        }
      } catch (error) {
        // One transcript's unexpected failure must not abort the rest of the sweep.
        console.error(`${LOG_PREFIX} Error reconciliando captura por pista:`, transcript.id, error?.stack ?? error);
      }
    }
  }

  async function retryTranscript({ transcriptId, profileId }) {
    const transcript = await prisma.callTranscript.findUnique({ where: { id: transcriptId } });
    if (!transcript) throw new CallTranscriptError("Transcripción no encontrada.", 404);
    await assertMember(transcript.conversationId, profileId);
    if (transcript.status !== "FAILED") {
      throw new CallTranscriptError("Solo se puede reintentar una transcripción fallida.", 409);
    }

    // A per-participant capture that produced no audio cannot be retried as
    // such (the call is over). Fall back to transcribing the mixed recording
    // made alongside it, without speaker attribution.
    let fallback = {};
    if (transcript.sourceKind === "PER_TRACK") {
      const readyTracks = await prisma.callTranscriptTrack.count({ where: { transcriptId, status: "READY" } });
      if (!readyTracks) {
        const recording = await prisma.callRecording.findFirst({
          where: { callId: transcript.callId, status: "READY", ...(transcript.recordingId ? { id: transcript.recordingId } : {}) },
          orderBy: { startedAt: "desc" },
        });
        if (!recording) {
          throw new CallTranscriptError(
            "No se capturó el audio de cada participante y no hay una grabación lista para transcribir. Si la grabación aún se procesa, intenta en un momento.",
            409,
          );
        }
        fallback = { sourceKind: "MIXED", recordingId: recording.id };
      }
    }

    // A manual retry is a deliberate new attempt by a human — reset the
    // automatic-retry budget rather than counting it against MAX_ATTEMPTS,
    // same spirit as pfm_receipt's retryReceipt() resetting FAILED -> PROCESSING.
    const updated = await prisma.callTranscript.update({
      where: { id: transcriptId },
      data: {
        ...fallback,
        status: "PENDING",
        attempts: 0,
        failureReason: null,
        leaseExpiresAt: null,
        workerInstanceId: null,
        startedAt: null,
      },
    });

    if (logAudit) {
      await logAudit({
        companyId: transcript.companyId,
        actorId: profileId,
        entityType: "CallTranscript",
        entityId: transcriptId,
        action: "chat.call_transcript.retry",
        after: { id: transcriptId, status: "PENDING" },
      }).catch((error) => console.warn(`${LOG_PREFIX} No se pudo escribir el audit log:`, error?.message ?? error));
    }

    return { id: updated.id, status: updated.status };
  }

  // Explicit "generar de nuevo" over an already-READY transcript — reuses
  // the same row instead of creating a second one, so there is never more
  // than one transcript per call to disambiguate between (spec §5.1 access
  // checks and the UI both assume that 1:1 shape). The Python worker's
  // write_result() already does an idempotent DELETE+INSERT of segments
  // keyed by transcript_id (see apps/transcriber/main.py), so resetting this
  // row back to PENDING and letting it get claimed again is enough to
  // "replace the previous version" — no separate supersede/versioning model.
  // `language` ("es", "en", "auto"...) re-runs it in a chosen language;
  // omitted keeps the transcript's current choice.
  async function regenerateTranscript({ transcriptId, profileId, language }) {
    const transcript = await prisma.callTranscript.findUnique({ where: { id: transcriptId } });
    if (!transcript) throw new CallTranscriptError("Transcripción no encontrada.", 404);
    await assertMember(transcript.conversationId, profileId);
    if (transcript.status !== "READY") {
      throw new CallTranscriptError("Solo se puede regenerar una transcripción lista.", 409);
    }

    // Deleted up front (rather than left for the worker to clear once it
    // claims the job) so a client polling getTranscript() during the brief
    // PENDING window never sees the outgoing segments next to a status that
    // says they're stale.
    await prisma.callTranscriptSegment.deleteMany({ where: { transcriptId } });
    let context = {};
    if (vocabularyService) {
      const sourceCall = await prisma.call.findUnique({ where: { id: transcript.callId } });
      if (sourceCall) context = await requestContext(transcript.companyId, sourceCall);
    }
    const updated = await prisma.callTranscript.update({
      where: { id: transcriptId },
      data: {
        ...context,
        status: "PENDING",
        attempts: 0,
        failureReason: null,
        leaseExpiresAt: null,
        workerInstanceId: null,
        startedAt: null,
        completedAt: null,
        durationMs: null,
        model: null,
        language: null,
        ...(language === undefined ? {} : { requestedLanguage: normalizeLanguage(language) }),
        finalizedAt: null,
        expiresAt: null,
        progressStage: null,
        progressPercent: null,
      },
    });

    if (logAudit) {
      await logAudit({
        companyId: transcript.companyId,
        actorId: profileId,
        entityType: "CallTranscript",
        entityId: transcriptId,
        action: "chat.call_transcript.regenerate",
        after: { id: transcriptId, status: "PENDING" },
      }).catch((error) => console.warn(`${LOG_PREFIX} No se pudo escribir el audit log:`, error?.message ?? error));
    }

    return { id: updated.id, status: updated.status };
  }

  // companyId (optional): the caller's active company; a transcript of another company is not served through it.
  async function listTranscripts({ conversationId, profileId, companyId = null }) {
    await assertMember(conversationId, profileId);
    return prisma.callTranscript.findMany({
      where: { conversationId, ...(companyId ? { companyId } : {}) },
      orderBy: { createdAt: "desc" },
    });
  }

  async function getTranscript({ transcriptId, profileId, companyId = null }) {
    const row = await prisma.callTranscript.findUnique({
      where: { id: transcriptId },
      include: {
        tracks: {
          select: {
            status: true,
            livekitIdentity: true,
            speakerUser: { select: { displayName: true } },
            speakerGuest: { select: { displayName: true } },
          },
        },
        segments: {
          orderBy: { startMs: "asc" },
          // V2 (PER_TRACK) only — a MIXED (V1) segment never has either FK
          // set, so speakerUser/speakerGuest both come back null and the
          // frontend falls back to its current unattributed rendering.
          include: {
            speakerUser: { select: { displayName: true } },
            speakerGuest: { select: { displayName: true } },
          },
        },
      },
    });
    if (!row || (companyId && row.companyId !== companyId)) throw new CallTranscriptError("Transcripción no encontrada.", 404);
    await assertMember(row.conversationId, profileId);
    // Flatten the resolved name onto speakerLabel — TranscriptViewerDialog.jsx
    // already renders segment.speakerLabel as a plain string (anticipated
    // ahead of V2 landing); it never reads speakerUser/speakerGuest directly.
    const { tracks = [], ...transcript } = row;
    // Speakers whose audio never made it: a FAILED track and no READY one.
    const captured = new Set(tracks.filter((t) => t.status === "READY").map((t) => t.livekitIdentity));
    const missingSpeakers = row.sourceKind !== "PER_TRACK" ? [] : [...new Set(tracks
      .filter((t) => t.status === "FAILED" && !captured.has(t.livekitIdentity))
      .map((t) => t.speakerUser?.displayName ?? t.speakerGuest?.displayName)
      .filter(Boolean))];
    return {
      ...transcript,
      missingSpeakers,
      segments: row.segments.map((segment) => ({
        ...segment,
        speakerLabel: segment.speakerUser?.displayName ?? segment.speakerGuest?.displayName ?? segment.speakerLabel ?? null,
      })),
    };
  }

  // A member fixes one segment by hand. The first edit keeps the engine's
  // text in originalText; `revert` restores it. A small word-level replacement
  // is remembered in the company glossary so the next transcripts hear it right.
  async function updateSegmentText({ transcriptId, segmentId, text, revert = false, profileId }) {
    const transcript = await prisma.callTranscript.findUnique({ where: { id: transcriptId } });
    if (!transcript) throw new CallTranscriptError("Transcripción no encontrada.", 404);
    await assertMember(transcript.conversationId, profileId);
    if (transcript.status !== "READY") {
      throw new CallTranscriptError("Solo se puede editar una transcripción lista.", 409);
    }
    const segment = await prisma.callTranscriptSegment.findFirst({ where: { id: segmentId, transcriptId } });
    if (!segment) throw new CallTranscriptError("Segmento no encontrado.", 404);

    if (revert) {
      if (segment.originalText == null) return { id: segment.id, text: segment.text, originalText: null };
      return prisma.callTranscriptSegment.update({
        where: { id: segment.id },
        data: { text: segment.originalText, originalText: null },
        select: { id: true, text: true, originalText: true },
      });
    }

    const next = String(text ?? "").replace(/\s+/g, " ").trim();
    if (!next || next.length > 4000) throw new CallTranscriptError("El texto del segmento no es válido.", 400);
    if (next === segment.text) return { id: segment.id, text: segment.text, originalText: segment.originalText };

    const original = segment.originalText ?? segment.text;
    const updated = await prisma.callTranscriptSegment.update({
      where: { id: segment.id },
      // Typing the original text back is a revert, not an edit.
      data: next === original ? { text: next, originalText: null } : { text: next, originalText: original },
      select: { id: true, text: true, originalText: true },
    });
    if (vocabularyService && next !== original) {
      await vocabularyService.learnFromEdit({ companyId: transcript.companyId, before: segment.text, after: next })
        .catch((error) => console.warn(`${LOG_PREFIX} No se pudo aprender de la edición:`, error?.message ?? error));
    }
    return updated;
  }

  // Admin-style action: requires chat.calls.transcript.manage at the route
  // level (role gate) plus conversation membership here (IDOR gate), mirroring
  // how chat.calls.record gates recording deletion.
  async function deleteTranscript({ transcriptId, profileId }) {
    const row = await prisma.callTranscript.findUnique({ where: { id: transcriptId } });
    if (!row) throw new CallTranscriptError("Transcripción no encontrada.", 404);
    await assertMember(row.conversationId, profileId);
    if (row.status === "PROCESSING" || row.status === "CAPTURING") {
      throw new CallTranscriptError("Espera a que termine de procesarse antes de eliminarla.", 409);
    }
    await prisma.callTranscript.delete({ where: { id: transcriptId } }); // cascades call_transcript_segment, call_transcript_track

    if (logAudit) {
      await logAudit({
        companyId: row.companyId,
        actorId: profileId,
        entityType: "CallTranscript",
        entityId: transcriptId,
        action: "chat.call_transcript.delete",
        after: null,
      }).catch((error) => console.warn(`${LOG_PREFIX} No se pudo escribir el audit log:`, error?.message ?? error));
    }
  }

  async function retentionDays() {
    try {
      const row = await prisma.instanceConfig.findUnique({ where: { key: RETENTION_CONFIG_KEY } });
      const parsed = row?.value != null ? Number(row.value) : null;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RETENTION_DAYS;
    } catch (error) {
      console.warn(`${LOG_PREFIX} No se pudo leer la retención configurada, usando el valor por defecto:`, error?.message ?? error);
      return DEFAULT_RETENTION_DAYS;
    }
  }

  // Periodic sweep (wired alongside the recording sweeps in
  // apps/api/src/routes/calls/index.js). The Python worker never talks to
  // Hono or Supabase — this is how the API notices a transcript went READY:
  // polling Postgres, same "no webhooks, only polling" pattern the rest of
  // runly.calls already uses for LiveKit/Egress state.
  async function reconcileReadyTranscripts() {
    const rows = await prisma.callTranscript.findMany({
      where: { status: "READY", finalizedAt: null },
    });
    if (!rows.length) return;

    const days = await retentionDays();
    for (const row of rows) {
      try {
        if (vocabularyService) {
          await vocabularyService.applyRules({ transcriptId: row.id, companyId: row.companyId })
            .catch((error) => console.warn(`${LOG_PREFIX} No se pudieron aplicar las correcciones del glosario:`, row.id, error?.message ?? error));
        }
        if (onTranscriptReady) {
          await onTranscriptReady({ ...row });
        }
        await prisma.callTranscript.update({
          where: { id: row.id },
          data: {
            finalizedAt: now(),
            expiresAt: new Date(now().getTime() + days * 24 * 60 * 60 * 1000),
          },
        });
      } catch (error) {
        // Left unfinalized on purpose — retried next tick. A transient chat
        // broadcast failure must not silently skip setting expiresAt forever.
        console.warn(`${LOG_PREFIX} No se pudo finalizar una transcripción lista (se reintentará):`, row.id, error?.message ?? error);
      }
    }
  }

  // Spec §5.7 — retention is independent of CallRecording's own 90-day
  // cleanup. Hard delete. For V1 (MIXED) there is nothing in Storage to
  // remove — segments live only in Postgres, cascaded via the FK. For V2
  // (PER_TRACK) each track's audio file DOES live in Storage (trackObjectKey)
  // and must be removed explicitly, same "skip and retry on failure, never
  // half-delete" principle as call-recording-service.js's own cleanup.
  async function cleanupExpiredTranscripts() {
    const expired = await prisma.callTranscript.findMany({
      where: { status: "READY", expiresAt: { lt: now() }, NOT: { companyId: { in: (await prisma.$queryRaw`SELECT company_id FROM runly_lifecycle.company_deletion WHERE state <> 'CANCELLED'`).map(r => r.company_id) } } },
      include: { tracks: { select: { objectKey: true } } },
    });
    if (!expired.length) return 0;

    if (supabaseAdmin) {
      const keys = expired.flatMap((t) => t.tracks.map((tr) => tr.objectKey).filter(Boolean));
      // A failed or timed-out attempt can leave audio no row points to.
      for (const t of expired.filter((row) => row.sourceKind === "PER_TRACK")) {
        const folder = `recordings/transcripts/${t.conversationId}/${t.callId}/${t.id}`;
        const { data, error } = await supabaseAdmin.storage.from(RECORDING_BUCKET).list(folder, { limit: 1000 });
        if (error) {
          console.warn(`${LOG_PREFIX} No se pudieron listar los archivos de una transcripción expirada (se reintentará):`, t.id, error.message ?? error);
          return 0;
        }
        for (const file of data ?? []) {
          const key = `${folder}/${file.name}`;
          if (!keys.includes(key)) keys.push(key);
        }
      }
      if (keys.length) {
        const { error } = await supabaseAdmin.storage.from(RECORDING_BUCKET).remove(keys);
        if (error) {
          console.warn(`${LOG_PREFIX} No se pudieron borrar los archivos de pistas expiradas (se reintentará):`, error.message ?? error);
          return 0; // never delete the DB rows if their storage objects might still be orphaned
        }
      }
    }

    const { count } = await prisma.callTranscript.deleteMany({
      where: { id: { in: expired.map((r) => r.id) } },
    });
    return count;
  }

  return {
    requestTranscript,
    requestTrackTranscription,
    stopTrackTranscription,
    retryTranscript,
    regenerateTranscript,
    listTranscripts,
    getTranscript,
    deleteTranscript,
    updateSegmentText,
    reconcileReadyTranscripts,
    reconcileActiveTranscriptTracks,
    cleanupExpiredTranscripts,
  };
}
