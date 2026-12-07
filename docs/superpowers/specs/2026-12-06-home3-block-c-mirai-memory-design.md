# Home 3 Block C — MirAI Memory and Hybrid Intelligence (design)

Status: approved by the owner on 2026-12-06 (Block C authorization). Builds on Blocks A and B
(`docs/RUNLY_HOME_3_CONVERSATIONAL_C0.md` §16-18). No new gateway, no vector store, no paid embeddings.

## Goals

1. One Home conversation holds deterministic turns and explicit MirAI turns, in any order, with the same history.
2. A structured, server-kept memory per conversation (several work contexts, documents, active context) that the
   deterministic engine uses without any model and MirAI reads through a budgeted Context Builder.
3. Measured AI usage (reported vs estimated tokens, per call, classifier apart) in `chat_mirai_run`.
4. Historical results, memory and model context never reveal what the reader can no longer see.
5. Deleted conversations: 30-day retention, explicit permanent deletion, automatic purge.

## Decisions

- **Memory v2** (`chat_conversation_memory.state`, `v: 2`): `active` (the context the next continuation uses, kept
  under the same key the browser already reads), `contexts[]` (up to 8 earlier result contexts: plan, source,
  presentation, reply message id, time; Runly or MirAI origin), `documents[]` (up to 8 references: refId, name,
  kind, jobId, expiry). Written in the turn transaction with `version` + `FOR UPDATE`. A turn sent with a
  `baseVersion` older than the stored version never replaces the active context (it is added as an earlier one).
  v1 state is read as v2 transparently.
- **Continuations** stay deterministic in the browser (`continueQuery`). When the last answer is not the active
  result and the conversation has contexts from more than one source, the browser asks which result to continue
  (no model).
- **Hybrid turn**: `user.kind = 'mirai'` on `POST /home/conversations/:id/turns`. Requires `chat.mirai.use` (or admin)
  and a configured provider; otherwise 403/503 and nothing is stored, every deterministic feature keeps working. The
  bot joins the conversation as a member on the first MirAI turn. The reply is `kind: 'answer'`, `origin: 'mirai'`,
  with at most 2 result plans and 5 record references (recipes, never rows). Results answered by MirAI become
  memory contexts, so "Continuar desde aquí" and plain continuations work after a MirAI answer.
- **Home MirAI toolset**: `show_query_result`, `show_records`, `search_runly`, module read tools (`list_modules`,
  `use_module` and the read tools of the module), `read_home_document` (only when the conversation references a live
  temporary recognition), `web_search` when enabled. No chat-reading tools, no write proposals in this block.
- **Context Builder** (`apps/api/src/services/ai/context-builder.js`): provider-agnostic, pure. Sections: instructions
  (mandatory), current message (mandatory), memory line, deterministic digest of older turns, recent messages,
  retrieved older messages, document fragments, tool definitions, output reserve. Profiles `reduced` (4k input),
  `standard` (8k), `extended` (16k), each with an operation budget for all rounds (3x). Default: `reduced` for local
  models and the Groq free tier (8k tokens per minute), override with `MIRAI_CONTEXT_PROFILE`. Token estimate:
  `ceil(chars / 3) + 4` per message (conservative for Spanish, labelled `estimated`). Mandatory sections are never
  cut; when they do not fit, the turn answers asking for a shorter request.
- **Retrieval**: PostgreSQL full text (`to_tsvector('spanish')`) over the same conversation only, older than the
  recent window, at most 3 messages; no index (bounded by one conversation).
- **Summaries**: deterministic digest computed per MirAI turn from authorized memory; never stored, so it can never
  outlive a permission. No generative summary in this block (measured as unnecessary under the budgets; Block D can
  add one as a budgeted task). `summary`/`summary_upto_message_id` stay unused; the run records up to which message
  the digest covers.
- **Classifier**: only `live` changes behaviour (chat and general run the same loop). Deterministic rules: no web ->
  `chat` without a call; no live signal -> `chat`; strong live signal without company words -> `live`; otherwise the
  model classifier runs. Its usage is recorded as its own call.
- **Telemetry**: `chat_mirai_run` gains provider, feature, token columns (NULL = unknown, never 0), `usage_source`
  (`reported` | `partial` | `estimated` | `none`), estimated input tokens, calls, retries, classifier mode, cancelled,
  and `ai_calls` (per call: task, provider, model, tokens, ms, attempts; no content). Prompts are not stored.
- **Historical receipts**: a result receipt stores an access key (hash of admin flag, permission set and the
  source's own scope). On read, the receipt is shown only if the source is still available and the key matches (or
  the reader is admin); otherwise the message is marked `restricted`, counts and summary text are removed and the
  preview in the history is hidden. Memory contexts and model context use the same check.
- **Retention**: delete = `deleted_at` (hidden, memory removed, live temporary recognitions referenced by the
  conversation expire). The history offers "Eliminadas" with restore and permanent deletion. The worker purges
  conversations deleted more than 30 days ago (messages, members and memory cascade).
- **Excel/CSV after reload**: originals of sheets/CSV are kept in IndexedDB of the same browser, keyed by work
  session, 45-minute expiry, 25 MB cap, cleared on logout/identity change and swept at start. Never localStorage,
  never the server.

## Non-goals

OpenRouter, Vercel AI Gateway, streaming, budgets/costs in money, vector search, cross-conversation memory,
MirAI write proposals inside the Home, realtime between tabs.
