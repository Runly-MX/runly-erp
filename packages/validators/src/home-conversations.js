// Home 3 (Conversational Workspace) contract: what a Home message may carry in chat_messages.metadata.home.
// Typed data only, never HTML or components: the client renders each kind with its own closed renderer. Results keep
// the recipe (the runly.query/v1 plan) and a small receipt, never records; the API checks plans strictly (parsePlan).
import { z } from "zod";

export const HOME_MESSAGE_VERSION = 1;
export const HOME_MESSAGE_KINDS = [
  "text", "query", "result", "clarify", "record", "export", "report", "attachment", "attachments", "dataset", "document", "error", "proposal",
  "mirai", "answer", "search",
];
// Kinds the browser may declare as Runly's reply; result, clarify, proposal and answer are only ever written by the server.
export const HOME_CLIENT_REPLY_KINDS = ["text", "record", "export", "report", "attachment", "dataset", "document", "error"];

const KEY = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/);
const SOURCE_KEY = z.string().regex(/^[a-z][a-z0-9_.-]{1,79}\/[a-zA-Z][a-zA-Z0-9_]{0,39}$/);
const SHORT = z.string().trim().min(1).max(200);

// Outer shape only; the API validates the plan strictly against the source it names.
export const homePlanSchema = z.object({
  v: z.literal(1),
  module: z.string().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
  entity: KEY,
  op: z.string().max(20),
}).passthrough();

const receipt = z.object({
  kind: z.enum(["number", "groups", "series", "list"]),
  total: z.number().nullable(),
  groupCount: z.number().int().nonnegative().optional(),
  value: z.number().nullable().optional(),
  at: z.string().datetime(),
  // Block C: who could see what when it was counted (hash of admin flag, permissions and the module's own scope). A
  // reader whose key differs (and is not admin) gets the result as restricted: no counts, no summary.
  access: z.string().regex(/^[a-f0-9]{16}$/).optional(),
}).strict();
const ACCESS_USE = z.object({ module: z.string().regex(/^[a-z][a-z0-9_.-]{1,79}$/), key: z.string().regex(/^[a-f0-9]{16}$/) }).strict();

// CX5: what a turn replies to. The browser names only the message (and, optionally, the part the person selected); the
// server checks it belongs to the same conversation, is not deleted and is still visible to the reader, and checks a
// text fragment against the message itself. Row and group fragments are the person's own quote of a result they see.
export const HOME_REF_PART_KINDS = ["text", "row", "group", "record"];
const refPart = z.object({ kind: z.enum(HOME_REF_PART_KINDS), text: z.string().trim().min(1).max(600) }).strict();
export const homeReplyToSchema = z.object({ messageId: z.string().uuid(), part: refPart.optional() }).strict();
const storedRef = z.object({
  messageId: z.string().uuid(),
  author: z.enum(["user", "runly", "mirai"]),
  kind: z.string().max(20),
  part: refPart.optional(),
}).strict();

const base = { v: z.literal(HOME_MESSAGE_VERSION), origin: z.enum(["user", "runly", "mirai"]), ref: storedRef.optional() };
const REF = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const FILE_KIND = z.enum(["sheet", "csv", "pdf", "word", "text", "image"]);
// Files the person attached in one turn: names and sizes only; the bytes stay in the browser tab.
const attachedFile = z.object({ refId: REF, name: SHORT, fileKind: FILE_KIND, bytes: z.number().int().nonnegative() }).strict();
// What a query turn asked for besides the answer: a file to download, generated once when the turn is sent.
const RESULT_SET_ID=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const queryIntent = { resultSetId:RESULT_SET_ID.optional(), action: z.enum(["export", "report"]).nullable().optional(), format: z.enum(["xlsx", "csv", "pdf"]).nullable().optional() };
// Block E: a deterministic search over records and the existing file index. Only the recipe is stored, never hits or
// snippets: results are fetched when shown, with the reader's permissions at that moment.
export const HOME_SEARCH_SCOPES = ["all", "modules", "inventory", "files", "content"];
export const HOME_SEARCH_FILE_KINDS = ["image", "pdf", "doc", "sheet", "csv", "text"];
export const HOME_SEARCH_MATCHES = ["prefix", "suffix", "contains"];
const searchRecipe = {
  q: z.string().trim().min(1).max(200),
  scope: z.enum(HOME_SEARCH_SCOPES).default("all"),
  fileKind: z.enum(HOME_SEARCH_FILE_KINDS).nullable().default(null),
  // Where a partial identifier sits ("termina en 52NT"): ranks and labels hits, never rewrites the identifier.
  match: z.enum(HOME_SEARCH_MATCHES).nullable().optional(),
};

// Block E2: what MirAI read in an attached photo, in three groups; serials, models and amounts only as recognized.
const VTEXT = z.string().max(160);
const visionCard = z.object({
  summary: z.string().max(400).default(""),
  recognized: z.array(z.object({ field: z.string().max(60), value: VTEXT, evidence: VTEXT }).strict()).max(12),
  inferred: z.array(z.object({ field: z.string().max(60), value: VTEXT, reason: VTEXT }).strict()).max(12),
  unverifiable: z.array(z.object({ field: z.string().max(60), reason: VTEXT }).strict()).max(12),
  needsReview: z.boolean(),
  images: z.array(z.string().max(120)).max(2).default([]),
}).strict();
// A photo sent with a MirAI turn: downscaled by the browser (JPEG/PNG/WebP, 1.5 MB at most), used during the turn only.
const turnImage = z.object({ refId: REF, name: SHORT, mime: z.enum(["image/jpeg", "image/png", "image/webp"]), data: z.string().max(2_100_000).regex(/^[A-Za-z0-9+/=]+$/) }).strict();

export const homeMessageSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("text") }).strict(),
  z.object({ ...base, kind: z.literal("query"), plan: homePlanSchema, continuation: z.boolean().default(false), ...queryIntent }).strict(),
  z.object({ ...base, kind: z.literal("result"), resultSetId:RESULT_SET_ID.optional(), plan: homePlanSchema, sourceKey: SOURCE_KEY, receipt, presentation: z.enum(["number", "table", "bar", "pie", "line"]).optional() }).strict(),
  z.object({
    ...base, kind: z.literal("clarify"), plan: homePlanSchema,
    ambiguities: z.array(z.object({
      term: SHORT, reason: z.string().max(40),
      options: z.array(z.object({ filterKey: KEY, id: z.string().max(255), dimension: SHORT, label: SHORT }).strict()).max(20),
    }).strict()).max(6),
    unmatched: z.array(z.string().max(60)).max(6),
  }).strict(),
  // A record card: type and id only; its name and details are read live with the person's current permissions.
  z.object({ ...base, kind: z.literal("record"), entityType: KEY, recordId: z.string().uuid(), sourceKey: SOURCE_KEY.optional() }).strict(),
  z.object({ ...base, kind: z.literal("export"), plan: homePlanSchema, format: z.enum(["xlsx", "csv", "pdf"]), target: z.enum(["table", "records"]) }).strict(),
  z.object({ ...base, kind: z.literal("report"), plan: homePlanSchema, title: SHORT }).strict(),
  // A reference to a file the person attached; the file itself never leaves the browser or the temporary OCR store.
  z.object({
    ...base, kind: z.literal("attachment"), refId: REF, name: SHORT,
    fileKind: FILE_KIND, bytes: z.number().int().nonnegative(),
    expiresAt: z.string().datetime().nullable(), temp: z.literal(true),
  }).strict(),
  z.object({ ...base, kind: z.literal("attachments"), files: z.array(attachedFile).min(1).max(5) }).strict(),
  // Operations over an attached sheet (filter, group...), never its cells.
  z.object({ ...base, kind: z.literal("dataset"), attachmentRefId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), ops: z.array(z.record(z.string(), z.unknown())).max(20) }).strict(),
  // A temporary text recognition of an attached file: the job reference only. The recognized text stays in the temporary
  // store (same person, company and work session, until it expires) and is read from there again after a reload.
  z.object({
    ...base, kind: z.literal("document"), attachmentRefId: REF, name: SHORT.optional(), jobId: z.string().uuid().optional(),
    expiresAt: z.string().datetime().nullable().optional(), pages: z.number().int().nonnegative().optional(), chars: z.number().int().nonnegative().optional(),
  }).strict(),
  z.object({ ...base, kind: z.literal("error"), code: z.string().regex(/^[a-z0-9_.-]{1,40}$/), message: z.string().max(300) }).strict(),
  z.object({ ...base, kind: z.literal("proposal"), miraiProposalId: z.string().uuid() }).strict(),
  // Block C: the person asked MirAI explicitly (@MirAI or "Preguntar a MirAI") inside the Home conversation.
  z.object({ ...base, kind: z.literal("mirai") }).strict(),
  z.object({ ...base, kind: z.literal("search"), ...searchRecipe }).strict(),
  // MirAI's generative answer: plain text (the message body), plus recipes it showed (result plans, record ids), never
  // rows. `uses`: the modules it read and the reader's access key then, to hide it from a reader who lost access.
  z.object({
    ...base, kind: z.literal("answer"),
    results: z.array(z.object({ plan: homePlanSchema, sourceKey: SOURCE_KEY, title: SHORT, resultSetId:RESULT_SET_ID.optional() }).strict()).max(2).default([]),
    records: z.array(z.object({ entityType: KEY, recordId: z.string().uuid() }).strict()).max(5).default([]),
    // Document reconciliations MirAI produced: the alias only; rows are read when shown (access revalidated on every read).
    reconciliations: z.array(z.object({ alias: z.string().regex(/^R\d{1,4}$/), title: SHORT }).strict()).max(3).default([]),
    uses: z.array(ACCESS_USE).max(8).default([]),
    route: z.enum(["chat", "general", "live"]).optional(),
    cancelled: z.boolean().optional(),
    vision: z.array(visionCard).max(2).optional(),
    // A MirAI action proposal; its state is read live and only its author can see it.
    proposalId: z.string().uuid().optional(),
  }).strict(),
]);

const CLIENT_KEY = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

// POST /home/conversations/:id/turns. `user.kind` 'query' makes the server run the plan and write the reply itself;
// otherwise the browser may describe Runly's reply with one of HOME_CLIENT_REPLY_KINDS (origin is set by the server).
export const homeTurnSchema = z.object({
  clientKey: CLIENT_KEY,
  text: z.string().max(4000).default(""),
  // The memory version the browser composed this turn on: an older one never replaces the newer active context.
  baseVersion: z.number().int().nonnegative().optional(),
  user: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text") }).strict(),
    z.object({ kind: z.literal("mirai"), images: z.array(turnImage).max(2).optional() }).strict(),
    z.object({ kind: z.literal("search"), ...searchRecipe }).strict(),
    z.object({ kind: z.literal("query"), plan: homePlanSchema, continuation: z.boolean().default(false), ...queryIntent }).strict(),
    z.object({ kind: z.literal("attachments"), files: z.array(attachedFile).min(1).max(5) }).strict(),
  ]),
  reply: z.object({ kind: z.enum(HOME_CLIENT_REPLY_KINDS), body: z.string().max(4000).default("") }).passthrough().optional(),
  replyTo: homeReplyToSchema.optional(),
}).strict();

export const homeConversationPatchSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
}).strict().refine((p) => Object.keys(p).length > 0, { message: "Nada que cambiar." });
