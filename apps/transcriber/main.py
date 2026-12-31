"""runly-transcriber — servicio de transcripcion de llamadas (Etapa 2 de
docs/TRANSCRIPTION_IMPLEMENTATION_PLAN.md).

Proceso Python independiente que sondea directamente la tabla `call_transcript`
(patron "fila de BD como cola de trabajo", el mismo idioma que ya usa
apps/worker para OCR de recibos de PFM) usando una credencial de PostgreSQL de
minimo privilegio (ver infra/db/provision-transcriber-role.sql) — nunca la
credencial completa de la API. No expone ni consume ninguna API HTTP de Runly;
toda la logica de negocio (retencion, mensajes de sistema en el chat) vive en
apps/api/src/routes/calls/call-transcript-service.js, no aqui. Ver
docs/TRANSCRIPTION_SPEC.md para el diseno completo.

Responsabilidad de este proceso, y solo esta:
  - reclamar una fila PENDING (o PROCESSING con lease vencido) de forma
    atomica (FOR UPDATE SKIP LOCKED),
  - descargar el audio de la CallRecording asociada desde Supabase Storage,
  - extraer audio con ffmpeg, transcribir con faster-whisper,
  - escribir los segmentos de forma idempotente (DELETE + INSERT
    transaccional) y marcar la fila READY o FAILED,
  - renovar el lease (heartbeat) mientras el trabajo sigue en curso.
"""

import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import wave
from pathlib import Path

import boto3
import psycopg
from faster_whisper import WhisperModel

import groq_engine

LOG_PREFIX = "[runly-transcriber]"

# Debe coincidir con RECORDING_BUCKET en call-recording-service.js — las
# grabaciones y (en V1) el audio que transcribimos viven en el mismo bucket.
RECORDING_BUCKET = "runly-chat"

MAX_ATTEMPTS = int(os.environ.get("TRANSCRIBER_MAX_ATTEMPTS", "3"))
POLL_INTERVAL_S = int(os.environ.get("TRANSCRIBER_POLL_INTERVAL_MS", "20000")) / 1000
LEASE_MINUTES = int(os.environ.get("TRANSCRIBER_LEASE_MINUTES", "10"))
HEARTBEAT_MINUTES = int(os.environ.get("TRANSCRIBER_HEARTBEAT_MINUTES", "2"))

# Sin valor por defecto silencioso a "automatico" — hallazgo real de la Etapa 1
# (docs/TRANSCRIPTION_IMPLEMENTATION_PLAN.md, Etapa 2): el numero de hilos que
# faster-whisper autodetecta depende de los nucleos VISIBLES del contenedor,
# no del limite real de `--cpus`/`deploy.resources.limits.cpus`, lo que infla
# la RAM y puede ralentizar la transcripcion. Se exige un valor explicito,
# con un default conservador y una advertencia si no se configuro a proposito.
WHISPER_CPU_THREADS = os.environ.get("WHISPER_CPU_THREADS")
if WHISPER_CPU_THREADS is None:
    print(f"{LOG_PREFIX} WARNING: WHISPER_CPU_THREADS no configurado — usando 2 por defecto. "
          f"Fijalo explicitamente segun el limite real de CPU del contenedor (ver "
          f"docs/TRANSCRIPTION_IMPLEMENTATION_PLAN.md, Etapa 2).", file=sys.stderr)
    WHISPER_CPU_THREADS = 2
else:
    WHISPER_CPU_THREADS = int(WHISPER_CPU_THREADS)

# "small" (no "base") por la evidencia real de la Etapa 1 — sobre audio real
# con ruido, "base" produjo alucinaciones/bucles de repeticion mientras
# "small" no, y fue ademas mas rapido en el VPS de produccion real. Ver
# scripts/poc-transcription/RESULTS.md.
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "small")
WHISPER_COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")
WHISPER_LANGUAGE = os.environ.get("WHISPER_LANGUAGE") or None  # None = autodeteccion

DATABASE_URL = os.environ.get("TRANSCRIBER_DATABASE_URL")
WORKER_INSTANCE_ID = f"{os.uname().nodename if hasattr(os, 'uname') else 'transcriber'}-{os.getpid()}"


class TransientError(Exception):
    """Error recuperable — la fila vuelve a PENDING para reintentar."""


class PermanentError(Exception):
    """Error definitivo — la fila pasa directo a FAILED, sin agotar reintentos que no cambiarian el resultado."""


def s3_client():
    return boto3.client(
        "s3",
        endpoint_url=os.environ["SUPABASE_S3_ENDPOINT"],
        aws_access_key_id=os.environ["SUPABASE_S3_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["SUPABASE_S3_SECRET_ACCESS_KEY"],
        region_name=os.environ.get("SUPABASE_S3_REGION", "us-east-1"),
    )


def claim_next_job(conn):
    """Reclamo atomico — spec §4.2/§5.6. Devuelve None si no hay trabajo."""
    with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
        cur.execute(
            """
            UPDATE call_transcript
            SET status = 'PROCESSING',
                started_at = COALESCE(started_at, now()),
                attempts = attempts + 1,
                lease_expires_at = now() + make_interval(mins => %(lease_minutes)s),
                worker_instance_id = %(worker_id)s,
                progress_stage = 'DOWNLOADING',
                progress_percent = 0
            WHERE id = (
                SELECT id FROM call_transcript
                WHERE status = 'PENDING'
                   OR (status = 'PROCESSING' AND lease_expires_at < now())
                ORDER BY created_at ASC
                LIMIT 1
                FOR UPDATE SKIP LOCKED
            )
            RETURNING id, call_id, conversation_id, company_id, recording_id, source_kind, attempts,
                      requested_language, requested_engine, vocabulary_prompt
            """,
            {"lease_minutes": LEASE_MINUTES, "worker_id": WORKER_INSTANCE_ID},
        )
        row = cur.fetchone()
        conn.commit()
        return row


PROGRESS_MIN_INTERVAL_S = 4


def make_progress_reporter(conn, transcript_id):
    """Devuelve report(stage, percent) que escribe el avance en la fila para
    que la app muestre una barra de progreso. Limitado a una escritura cada
    PROGRESS_MIN_INTERVAL_S (salvo cambio de etapa); un fallo al escribir el
    progreso nunca interrumpe la transcripcion."""
    last = {"at": 0.0, "stage": None, "percent": None}

    def report(stage, percent):
        percent = max(0, min(100, int(percent)))
        now = time.monotonic()
        if stage == last["stage"] and (percent == last["percent"] or now - last["at"] < PROGRESS_MIN_INTERVAL_S):
            return
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE call_transcript SET progress_stage = %s, progress_percent = %s "
                    "WHERE id = %s AND status = 'PROCESSING'",
                    (stage, percent, transcript_id),
                )
            conn.commit()
            last.update(at=now, stage=stage, percent=percent)
        except Exception as error:  # noqa: BLE001
            conn.rollback()
            print(f"{LOG_PREFIX} No se pudo escribir el progreso de {transcript_id}: {error}", file=sys.stderr)

    return report


def start_heartbeat(conn_str, transcript_id, stop_event):
    """Renueva el lease cada HEARTBEAT_MINUTES mientras el trabajo sigue vivo
    — evita que un trabajo real pero lento (una reunion larga) sea reclamado
    por error por otro contenedor mientras se procesa con normalidad
    (spec §5.6). Corre en su propia conexion (un cursor/hilo separado del
    trabajo principal, que puede estar bloqueado en CPU con faster-whisper)."""

    def run():
        with psycopg.connect(conn_str) as hb_conn:
            while not stop_event.wait(HEARTBEAT_MINUTES * 60):
                try:
                    with hb_conn.cursor() as cur:
                        cur.execute(
                            "UPDATE call_transcript SET lease_expires_at = now() + make_interval(mins => %s) "
                            "WHERE id = %s AND status = 'PROCESSING'",
                            (LEASE_MINUTES, transcript_id),
                        )
                        hb_conn.commit()
                except Exception as error:  # noqa: BLE001 — un latido fallido no debe tumbar el worker
                    print(f"{LOG_PREFIX} heartbeat fallo para {transcript_id}: {error}", file=sys.stderr)

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread


def download_recording_audio(conn, recording_id, workdir: Path) -> Path:
    with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
        cur.execute("SELECT playlist_object_key FROM call_recording WHERE id = %s", (recording_id,))
        row = cur.fetchone()
    if not row or not row["playlist_object_key"]:
        raise PermanentError("La grabación no tiene un archivo de reproducción disponible.")

    playlist_key = row["playlist_object_key"]
    prefix = playlist_key.rsplit("/", 1)[0]
    s3 = s3_client()

    try:
        obj = s3.get_object(Bucket=RECORDING_BUCKET, Key=playlist_key)
        manifest_text = obj["Body"].read().decode("utf-8")
    except Exception as error:  # noqa: BLE001
        raise TransientError(f"No se pudo descargar el manifiesto de la grabación: {error}") from error

    segment_names = [
        line.strip() for line in manifest_text.splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]
    if not segment_names:
        raise PermanentError("El manifiesto de la grabación no referencia ningún segmento de audio.")

    combined_ts = workdir / "combined.ts"
    with open(combined_ts, "wb") as out:
        for name in segment_names:
            key = f"{prefix}/{name}"
            try:
                seg_obj = s3.get_object(Bucket=RECORDING_BUCKET, Key=key)
                out.write(seg_obj["Body"].read())
            except Exception as error:  # noqa: BLE001
                raise TransientError(f"No se pudo descargar el segmento {name}: {error}") from error

    audio_wav = workdir / "audio.wav"
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-i", str(combined_ts),
                "-vn", *AUDIO_FILTER_ARGS, "-acodec", "pcm_s16le", "-ar", "16000", "-ac", "1",
                str(audio_wav),
            ],
            check=True, capture_output=True, timeout=600,
        )
    except subprocess.CalledProcessError as error:
        raise PermanentError(f"ffmpeg no pudo extraer el audio: {error.stderr.decode(errors='replace')[:500]}") from error
    except subprocess.TimeoutExpired as error:
        raise TransientError(f"ffmpeg excedió el tiempo límite: {error}") from error

    return audio_wav


def download_track_audio(conn, transcript_id, workdir: Path, last_attempt=True):
    """V2 (PER_TRACK, spec §2.2/§3.1): descarga el archivo de audio de cada
    pista READY de esta transcripcion. A diferencia de la grabacion mezclada
    (un manifest HLS con muchos segmentos .ts), cada pista es un unico
    objeto (DirectFileOutput via startTrackEgress) — no hay manifest que
    resolver. Devuelve una lista de dicts {path, speaker_user_id,
    speaker_guest_id}. Si una pista falla al descargar y no es el ultimo
    intento, se lanza TransientError para reintentar el trabajo (no perder a un
    hablante); en el ultimo intento, o si falla ffmpeg, la pista se omite (se
    loguea) — las demas pistas siguen siendo utiles."""
    with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
        cur.execute(
            "SELECT object_key, speaker_user_id, speaker_guest_id, livekit_identity, offset_ms "
            "FROM call_transcript_track WHERE transcript_id = %s AND status = 'READY' AND object_key IS NOT NULL "
            "ORDER BY offset_ms ASC",
            (transcript_id,),
        )
        tracks = cur.fetchall()
    if not tracks:
        raise PermanentError("No hay pistas de audio listas para esta transcripción.")

    s3 = s3_client()
    result = []
    for i, track in enumerate(tracks):
        raw_path = workdir / f"track_{i}.ogg"
        try:
            obj = s3.get_object(Bucket=RECORDING_BUCKET, Key=track["object_key"])
            with open(raw_path, "wb") as out:
                out.write(obj["Body"].read())
        except Exception as error:  # noqa: BLE001
            if not last_attempt:
                raise TransientError(f"No se pudo descargar la pista {track['livekit_identity']}: {error}") from error
            print(f"{LOG_PREFIX} No se pudo descargar la pista {track['livekit_identity']} (se omite): {error}", file=sys.stderr)
            continue

        wav_path = workdir / f"track_{i}.wav"
        try:
            subprocess.run(
                [
                    "ffmpeg", "-y", "-i", str(raw_path),
                    "-vn", *AUDIO_FILTER_ARGS, "-acodec", "pcm_s16le", "-ar", "16000", "-ac", "1",
                    str(wav_path),
                ],
                check=True, capture_output=True, timeout=600,
            )
        except subprocess.CalledProcessError as error:
            print(f"{LOG_PREFIX} ffmpeg no pudo procesar la pista {track['livekit_identity']} (se omite): "
                  f"{error.stderr.decode(errors='replace')[:300]}", file=sys.stderr)
            continue
        except subprocess.TimeoutExpired as error:
            print(f"{LOG_PREFIX} ffmpeg excedió el tiempo límite en la pista {track['livekit_identity']} (se omite): {error}", file=sys.stderr)
            continue

        result.append({
            "path": wav_path,
            "speaker_user_id": track["speaker_user_id"],
            "speaker_guest_id": track["speaker_guest_id"],
            "offset_ms": track["offset_ms"] or 0,
        })

    if not result:
        raise TransientError("Ninguna pista de audio se pudo descargar o procesar; se reintentará.")
    return result


_model_cache = {}


def get_model():
    key = (WHISPER_MODEL, WHISPER_COMPUTE_TYPE, WHISPER_CPU_THREADS)
    if key not in _model_cache:
        print(f"{LOG_PREFIX} Cargando modelo {WHISPER_MODEL} ({WHISPER_COMPUTE_TYPE}, {WHISPER_CPU_THREADS} hilos)…")
        _model_cache.clear()  # un solo modelo en memoria a la vez — V1 procesa secuencialmente
        _model_cache[key] = WhisperModel(
            WHISPER_MODEL, device="cpu", compute_type=WHISPER_COMPUTE_TYPE, cpu_threads=WHISPER_CPU_THREADS,
        )
    return _model_cache[key]


# Speech clean-up before recognition: cut rumble below 80 Hz and even out quiet
# and loud speakers. TRANSCRIBER_AUDIO_FILTER="" disables it, or replaces it
# with any ffmpeg -af chain.
AUDIO_FILTER = os.environ.get("TRANSCRIBER_AUDIO_FILTER", "highpass=f=80,dynaudnorm=f=150:g=15")
AUDIO_FILTER_ARGS = ["-af", AUDIO_FILTER] if AUDIO_FILTER.strip() else []
# Vocabulary hint (names, acronyms, product terms) that biases recognition,
# e.g. "FIDS, SITA, AMS, CGA, kioscos, OCR". Keep it short (under ~200 words).
WHISPER_INITIAL_PROMPT = os.environ.get("WHISPER_INITIAL_PROMPT", "").strip() or None


# Whisper only honours roughly the last 224 tokens of a prompt; keep the whole
# hint inside that so the vocabulary is never the part that gets cut.
PROMPT_MAX_CHARS = 700
PROMPT_TAIL_CHARS = 120


def build_prompt(vocabulary_prompt, tail=""):
    """Instance-level hint + the per-meeting vocabulary + the end of the
    previous chunk (continuity across chunk boundaries)."""
    parts = [part for part in (WHISPER_INITIAL_PROMPT, vocabulary_prompt, tail) if part]
    return " ".join(parts)[-PROMPT_MAX_CHARS:] or None


def local_label():
    return f"faster-whisper-{WHISPER_MODEL}-{WHISPER_COMPUTE_TYPE}"


def wav_duration_s(path: Path):
    with wave.open(str(path)) as wav:
        return wav.getnframes() / float(wav.getframerate())


_NORMALIZE_RE = re.compile(r"[\W_]+", re.UNICODE)
# "esto es, esto es, esto es, esto es": the same 1-6 words repeated 4+ times.
_INLINE_LOOP_RE = re.compile(r"(\b\w+(?:\s+\w+){0,5})(?:[\s,.;:]+\1\b){3,}", re.IGNORECASE | re.UNICODE)


def collapse_repeats(segments, max_run=2):
    """Whisper loops on weak audio ("esto es / esto es / esto es ..."). Collapse
    a phrase repeated inside one segment and cap identical consecutive segments
    at max_run; legitimate short repeats ("Si. Si.") survive."""
    result = []
    last = None
    run = 0
    for seg in segments:
        text = _INLINE_LOOP_RE.sub(r"\1", seg["text"])
        key = _NORMALIZE_RE.sub(" ", text.lower()).strip()
        if key and key == last:
            run += 1
        else:
            run = 1
            last = key
        if run <= max_run:
            result.append({**seg, "text": text})
    return result


def transcribe_local(audio_path: Path, language, prompt, on_progress=None):
    """language: codigo ISO pedido por la transcripcion; None -> WHISPER_LANGUAGE
    del entorno o autodeteccion (que solo escucha los primeros segundos y suele
    confundir clips cortos en espanol con ingles). on_progress(fraccion 0-1)
    se llama a medida que faster-whisper entrega segmentos (es un generador
    perezoso: el trabajo real ocurre al iterarlo)."""
    model = get_model()
    segments_iter, info = model.transcribe(
        str(audio_path), language=language or WHISPER_LANGUAGE, vad_filter=True, condition_on_previous_text=True,
        initial_prompt=prompt,
    )
    total_s = getattr(info, "duration", 0) or 0
    segments = []
    for seg in segments_iter:
        segments.append({"start_ms": round(seg.start * 1000), "end_ms": round(seg.end * 1000), "text": seg.text.strip()})
        if on_progress and total_s > 0:
            on_progress(min(1.0, seg.end / total_s))
    duration_ms = round(total_s * 1000)
    return segments, duration_ms, getattr(info, "language", None)


def transcribe_groq(audio_path: Path, language, vocabulary_prompt, on_progress, used):
    """Hosted Whisper, chunk by chunk. A chunk the hosted service cannot serve
    (rate limit, outage) is transcribed locally instead, so the transcript is
    always completed; `used` records which engines contributed."""
    effective_language = language or WHISPER_LANGUAGE
    segments = []
    tail = ""
    with tempfile.TemporaryDirectory(prefix="groq-chunks-") as tmp:
        chunks = groq_engine.split_audio(audio_path, Path(tmp))
        for index, (chunk_path, offset_s) in enumerate(chunks):
            prompt = build_prompt(vocabulary_prompt, tail)
            try:
                chunk_segments = groq_engine.transcribe_chunk(chunk_path, effective_language, prompt)
                used.add(groq_engine.model_label())
                chunk_ms = [
                    {"start_ms": round(c["start"] * 1000), "end_ms": round(c["end"] * 1000), "text": c["text"]}
                    for c in chunk_segments
                ]
            except groq_engine.GroqUnavailable as error:
                print(f"{LOG_PREFIX} Motor externo no disponible para el fragmento {index + 1}/{len(chunks)}; "
                      f"se usa el modelo local: {error}", file=sys.stderr)
                chunk_ms, _, _ = transcribe_local(chunk_path, language, prompt)
                used.add(local_label())
            for seg in chunk_ms:
                segments.append({
                    **seg,
                    "start_ms": seg["start_ms"] + offset_s * 1000,
                    "end_ms": seg["end_ms"] + offset_s * 1000,
                })
            if chunk_ms:
                tail = " ".join(seg["text"] for seg in chunk_ms)[-PROMPT_TAIL_CHARS:]
            if on_progress:
                on_progress((index + 1) / len(chunks))
    return segments, round(wav_duration_s(audio_path) * 1000), effective_language


def transcribe(audio_path: Path, language=None, on_progress=None, engine="LOCAL", vocabulary_prompt=None, used=None):
    """Engine GROQ only when the instance has a Groq key; otherwise (and for
    every failure) the local model, so behaviour without a key is unchanged."""
    used = used if used is not None else set()
    if engine == "GROQ" and groq_engine.is_available():
        try:
            segments, duration_ms, detected = transcribe_groq(audio_path, language, vocabulary_prompt, on_progress, used)
            return collapse_repeats(segments), duration_ms, detected
        except groq_engine.GroqUnavailable as error:
            print(f"{LOG_PREFIX} Motor externo no disponible; se usa el modelo local: {error}", file=sys.stderr)
    segments, duration_ms, detected = transcribe_local(audio_path, language, build_prompt(vocabulary_prompt), on_progress)
    used.add(local_label())
    return collapse_repeats(segments), duration_ms, detected


def transcribe_tracks(tracks, language=None, on_progress=None, engine="LOCAL", vocabulary_prompt=None, used=None):
    """V2 (PER_TRACK, spec §2.2): transcribe cada pista por separado y fusiona
    los segmentos en la linea de tiempo de la llamada, atribuyendo cada uno a
    la identidad ya conocida de esa pista — sin diarizacion acustica.

    Cada pista trae offset_ms: cuando empezo su captura respecto al inicio de
    la transcripcion (quien entra tarde o se reconecta tiene una pista nueva
    que no arranca en 0). Sin sumarlo, sus segmentos quedarian mezclados con
    los del inicio de la llamada."""
    all_segments = []
    max_duration_ms = 0
    detected_language = None
    count = len(tracks)
    for index, track in enumerate(tracks):
        track_progress = (lambda frac, i=index: on_progress((i + frac) / count)) if on_progress else None
        segments, duration_ms, detected = transcribe(
            track["path"], language, track_progress, engine, vocabulary_prompt, used,
        )
        offset_ms = track.get("offset_ms") or 0
        max_duration_ms = max(max_duration_ms, offset_ms + duration_ms)
        detected_language = detected_language or detected
        for seg in segments:
            all_segments.append({
                **seg,
                "start_ms": seg["start_ms"] + offset_ms,
                "end_ms": seg["end_ms"] + offset_ms,
                "speaker_user_id": track["speaker_user_id"],
                "speaker_guest_id": track["speaker_guest_id"],
            })
    all_segments.sort(key=lambda s: s["start_ms"])
    return all_segments, max_duration_ms, detected_language


def write_result(conn, transcript_id, segments, duration_ms, language, model_label=None):
    """Escritura idempotente y transaccional — spec §5.6: si este trabajo fue
    reclamado dos veces por error (lease vencido de forma espuria), el
    segundo intento en completarse deja el resultado correcto sin duplicar
    segmentos, en vez de intentar prevenir la doble ejecucion en si (eso ya
    lo hace el lease + FOR UPDATE SKIP LOCKED)."""
    with conn.cursor() as cur:
        cur.execute("DELETE FROM call_transcript_segment WHERE transcript_id = %s", (transcript_id,))
        if segments:
            cur.executemany(
                "INSERT INTO call_transcript_segment "
                "(transcript_id, start_ms, end_ms, text, speaker_user_id, speaker_guest_id) "
                "VALUES (%(transcript_id)s, %(start_ms)s, %(end_ms)s, %(text)s, %(speaker_user_id)s, %(speaker_guest_id)s)",
                [
                    {
                        **seg,
                        "transcript_id": transcript_id,
                        # MIXED segments (V1) never set these — .get() defaults to NULL.
                        "speaker_user_id": seg.get("speaker_user_id"),
                        "speaker_guest_id": seg.get("speaker_guest_id"),
                    }
                    for seg in segments
                ],
            )
        cur.execute(
            "UPDATE call_transcript SET status = 'READY', duration_ms = %s, completed_at = now(), "
            "model = %s, language = %s, lease_expires_at = NULL, progress_stage = NULL, progress_percent = NULL "
            "WHERE id = %s",
            (duration_ms, model_label or local_label(), language, transcript_id),
        )
    conn.commit()


def mark_transient_failure(conn, transcript_id, attempts, reason):
    if attempts >= MAX_ATTEMPTS:
        mark_permanent_failure(conn, transcript_id, f"{reason} (máximo de reintentos alcanzado)")
        return
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE call_transcript SET status = 'PENDING', lease_expires_at = NULL, failure_reason = %s, "
            "progress_stage = NULL, progress_percent = NULL WHERE id = %s",
            (str(reason)[:500], transcript_id),
        )
    conn.commit()


def mark_permanent_failure(conn, transcript_id, reason):
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE call_transcript SET status = 'FAILED', lease_expires_at = NULL, failure_reason = %s, "
            "completed_at = now(), progress_stage = NULL, progress_percent = NULL WHERE id = %s",
            (str(reason)[:500], transcript_id),
        )
    conn.commit()


def process_job(conn, job):
    transcript_id = job["id"]
    stop_heartbeat = threading.Event()
    heartbeat_thread = start_heartbeat(DATABASE_URL, transcript_id, stop_heartbeat)
    try:
        with tempfile.TemporaryDirectory(prefix=f"transcript-{transcript_id}-") as tmp:
            workdir = Path(tmp)
            report = make_progress_reporter(conn, transcript_id)
            on_progress = lambda frac: report("TRANSCRIBING", frac * 100)  # noqa: E731
            engine = job.get("requested_engine") or "LOCAL"
            vocabulary = job.get("vocabulary_prompt")
            used = set()
            if job["source_kind"] == "PER_TRACK":
                tracks = download_track_audio(conn, transcript_id, workdir, last_attempt=job["attempts"] >= MAX_ATTEMPTS)
                report("TRANSCRIBING", 0)
                segments, duration_ms, language = transcribe_tracks(
                    tracks, job.get("requested_language"), on_progress, engine, vocabulary, used,
                )
            else:
                audio_path = download_recording_audio(conn, job["recording_id"], workdir)
                report("TRANSCRIBING", 0)
                segments, duration_ms, language = transcribe(
                    audio_path, job.get("requested_language"), on_progress, engine, vocabulary, used,
                )
            report("SAVING", 100)
            write_result(conn, transcript_id, segments, duration_ms, language, "+".join(sorted(used)) or None)
            print(f"{LOG_PREFIX} Transcripción {transcript_id} lista — {len(segments)} segmentos, {duration_ms}ms.")
    except TransientError as error:
        print(f"{LOG_PREFIX} Error transitorio en {transcript_id} (se reintentará): {error}", file=sys.stderr)
        mark_transient_failure(conn, transcript_id, job["attempts"], error)
    except PermanentError as error:
        print(f"{LOG_PREFIX} Error definitivo en {transcript_id}: {error}", file=sys.stderr)
        mark_permanent_failure(conn, transcript_id, error)
    except Exception as error:  # noqa: BLE001 — cualquier otra cosa se trata como transitoria, nunca tumba el proceso
        print(f"{LOG_PREFIX} Error inesperado en {transcript_id} (se reintentará): {error}", file=sys.stderr)
        traceback.print_exc()
        mark_transient_failure(conn, transcript_id, job["attempts"], f"Error inesperado: {error}")
    finally:
        stop_heartbeat.set()
        heartbeat_thread.join(timeout=5)
        # Nota: si la fila fue borrada por la API mientras se procesaba
        # (DELETE /calls/transcripts/:id), los UPDATE de arriba simplemente
        # afectan 0 filas — psycopg no lanza error por eso, es un no-op seguro.


def main():
    if not DATABASE_URL:
        print(f"{LOG_PREFIX} TRANSCRIBER_DATABASE_URL no configurado — abortando.", file=sys.stderr)
        sys.exit(1)

    print(f"{LOG_PREFIX} Iniciado. Modelo={WHISPER_MODEL} hilos={WHISPER_CPU_THREADS} "
          f"motor_externo={'si' if groq_engine.is_available() else 'no'} "
          f"sondeo={POLL_INTERVAL_S}s lease={LEASE_MINUTES}min worker_id={WORKER_INSTANCE_ID}")

    while True:
        try:
            with psycopg.connect(DATABASE_URL) as conn:
                job = claim_next_job(conn)
                if job:
                    process_job(conn, job)
                    continue  # revisa inmediatamente si hay mas trabajo pendiente
        except psycopg.OperationalError as error:
            print(f"{LOG_PREFIX} Error de conexión a la base de datos (se reintentará): {error}", file=sys.stderr)
        except Exception as error:  # noqa: BLE001 — el bucle principal nunca debe morir
            print(f"{LOG_PREFIX} Error inesperado en el bucle principal: {error}", file=sys.stderr)
            traceback.print_exc()
        time.sleep(POLL_INTERVAL_S)


if __name__ == "__main__":
    main()
