// MirAI 2.0 Block E2: MirAI looks at a photo the person attached in the Home conversation. OCR first: the Home reads
// documents through read_home_document; this tool is offered only when the turn carries live image attachments
// (downscaled in the browser, never stored) and the model decides a visual question needs it. The answer is
// structured and normalized here so serials, models and amounts are never guessed: they count only when read in the
// image with evidence; anything else goes to "unverifiable". Nothing is written to any record.

export const MAX_IMAGES = 2;
export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const MAX_ITEMS = 12;
// Data the person may act on (an inventory serial, a model, a price): never accepted from inference.
const STRICT_FIELD = /seri|s\/n|\bsn\b|model|monto|importe|total|precio|amount|price|folio|factura|rfc|placa|imei|mac/i;

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export const VISION_PROMPT = [
  "Eres un lector de imagenes para un ERP. Responde SOLO un objeto JSON con esta forma:",
  '{"summary": string, "recognized": [{"field": string, "value": string, "evidence": string}], "inferred": [{"field": string, "value": string, "reason": string}], "unverifiable": [{"field": string, "reason": string}], "needsReview": boolean}',
  "recognized: solo lo que se lee o se ve con claridad en la imagen; evidence dice donde (etiqueta, placa, ticket...).",
  "Numeros de serie, modelos, montos, folios e identificadores: solo en recognized si se leen completos y legibles; si estan cortados, borrosos o no aparecen, van en unverifiable. Nunca los inventes ni los completes.",
  "inferred: deducciones razonables (tipo de equipo, estado aparente), siempre como deduccion.",
  "needsReview: true si algo importante no se pudo leer con certeza. Responde en espanol.",
].join("\n");

// Model output (string or object) -> the stored, rendered shape. Pure.
export function normalizeVision(raw) {
  let v = raw;
  if (typeof raw === "string") {
    const m = raw.match(/\{[\s\S]*\}/);
    try { v = JSON.parse(m ? m[0] : raw); } catch { v = null; }
  }
  if (!v || typeof v !== "object") return null;
  const list = (x) => (Array.isArray(x) ? x : []).filter((i) => i && typeof i === "object");
  const recognized = [];
  const inferred = [];
  const unverifiable = list(v.unverifiable).map((i) => ({ field: clip(i.field, 60), reason: clip(i.reason, 160) })).filter((i) => i.field);
  for (const i of list(v.recognized)) {
    const item = { field: clip(i.field, 60), value: clip(i.value, 160), evidence: clip(i.evidence, 160) };
    if (!item.field || !item.value) continue;
    if (!item.evidence) unverifiable.push({ field: item.field, reason: "Sin evidencia visible en la imagen." });
    else recognized.push(item);
  }
  for (const i of list(v.inferred)) {
    const item = { field: clip(i.field, 60), value: clip(i.value, 160), reason: clip(i.reason, 160) };
    if (!item.field || !item.value) continue;
    if (STRICT_FIELD.test(item.field)) unverifiable.push({ field: item.field, reason: "No se lee en la imagen; no se acepta como deducción." });
    else inferred.push(item);
  }
  return {
    summary: clip(v.summary, 400),
    recognized: recognized.slice(0, MAX_ITEMS),
    inferred: inferred.slice(0, MAX_ITEMS),
    unverifiable: unverifiable.slice(0, MAX_ITEMS),
    needsReview: Boolean(v.needsReview) || unverifiable.length > 0,
  };
}

// Turn images as the browser sent them -> data URLs for the provider. Only JPEG/PNG/WebP, within the size cap.
export function imageParts(images = []) {
  return images.slice(0, MAX_IMAGES).flatMap((img) => {
    const bytes = Math.floor((String(img.data ?? "").length * 3) / 4);
    if (!/^image\/(jpeg|png|webp)$/.test(img.mime) || bytes > MAX_IMAGE_BYTES) return [];
    return [{ type: "image_url", image_url: { url: `data:${img.mime};base64,${img.data}` } }];
  });
}

export const LOOK_AT_IMAGE_DEF = {
  type: "function",
  function: {
    name: "look_at_image",
    description: "Mira las fotos que la persona adjunto en este turno cuando la pregunta es visual (que equipo es, que dice una etiqueta, en que estado esta). Para leer texto de documentos usa read_home_document. No escribe nada en Runly.",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string", description: "Que hay que mirar en la imagen." },
        refId: { type: "string", description: "Opcional: el adjunto concreto; sin el, se miran todas (max. 2)." },
      },
      required: ["question"],
    },
  },
};

// callModel({ messages }) -> message. -> tool result for the model, and the card kept for the answer.
export async function lookAtImage(args, ctx, callModel) {
  const pool = ctx.images ?? [];
  const chosen = args?.refId ? pool.filter((i) => i.refId === args.refId) : pool;
  const parts = imageParts(chosen);
  if (!parts.length) return { error: "No hay una imagen disponible en este turno. Pide a la persona que la adjunte." };
  const msg = await callModel({
    messages: [
      { role: "system", content: VISION_PROMPT },
      { role: "user", content: [{ type: "text", text: clip(args?.question || "Describe lo que se ve.", 500) }, ...parts] },
    ],
  });
  const card = normalizeVision(msg?.content);
  if (!card) return { error: "No se pudo leer la imagen con certeza." };
  (ctx.visionCards ??= []).push({ ...card, images: chosen.slice(0, MAX_IMAGES).map((i) => clip(i.name, 120)) });
  return { ...card, note: "Reporta solo lo reconocido como dato; lo inferido como deduccion; lo no verificable, dilo. No crees registros." };
}
