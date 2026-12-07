// apps/api/src/services/ai/ai-task-profiles.js
//
// Fixed task -> routing profile table (spec: docs/superpowers/specs/
// 2026-09-26-unified-ai-provider-router-design.md §5). Not configurable at
// runtime by design (spec non-goal 1) — adding a new AI-backed task means
// adding a new entry here, in code, reviewed like any other change.
//
// weight: "light" -> OLLAMA_MODEL_LIGHT (qwen3:4b) when routed locally.
//         "heavy" -> OLLAMA_MODEL_HEAVY (qwen3:8b) when routed locally.
// localCapable: false always resolves to Groq, regardless of AI_LOCAL_ENABLED
//   (vision tasks, and mirai_web's Tavily/compound live-search turn — see
//   spec non-goal 3).
// envOverrideVar: existing per-task Groq model override env var(s), checked
//   in order. Setting one always forces Groq with that model (explicit
//   operator choice wins over automatic local routing — spec edge case 4).
// envBaseUrlOverrideVar: only ledger_import_text has a pre-existing custom
//   Groq base URL override (LEDGER_IMPORT_BASE_URL); every other task uses
//   the shared GROQ_BASE_URL from ai-providers.js.
// groqDefaultModel: the model sent to Groq both when routing normally
//   resolves to Groq for this task, and as the fallback model when a local
//   (Ollama) attempt fails — see ai-router.js's circuit breaker.
// Block D (MirAI 2.0, spec 2026-12-06-mirai-block-d-gateway-design.md):
// dataClass: what the request carries (general | business | financial | documents | images | transcripts); the
//   instance privacy policy decides which targets may receive it.
// needs: capabilities the model must have on the Gateway (tools, structured, vision).
// gateway: false keeps the task off the Gateway (Groq-specific live search; vision until Block E).
// gatewayPreferred: the balanced profile sends this heavy task to the Gateway first.
// gatewaySwitch (Block E2): the task reaches the Gateway only when settings.gateway[gatewaySwitch] is on.
export const TASK_PROFILES = {
  mirai_classify: {
    dataClass: "business", needs: {}, gateway: true, gatewayPreferred: false,
    weight: "light",
    localCapable: true,
    envOverrideVar: "CHAT_MIRAI_ROUTER_MODEL",
    groqDefaultModel: "openai/gpt-oss-120b",
  },
  mirai_chat: {
    dataClass: "business", needs: { tools: true }, gateway: true, gatewayPreferred: false,
    weight: "heavy",
    localCapable: true,
    envOverrideVar: "CHAT_MIRAI_MODEL",
    groqDefaultModel: "openai/gpt-oss-120b",
  },
  mirai_web: {
    dataClass: "general", needs: {}, gateway: false, gatewayPreferred: false,
    weight: "heavy",
    localCapable: false,
    envOverrideVar: "CHAT_MIRAI_WEB_MODEL",
    groqDefaultModel: "groq/compound-mini",
  },
  // "Crear con IA" in the Module Builder: description -> module definition JSON.
  builder_draft: {
    dataClass: "general", needs: { structured: true }, gateway: true, gatewayPreferred: true,
    weight: "heavy",
    localCapable: true,
    envOverrideVar: "BUILDER_DRAFT_MODEL",
    groqDefaultModel: "openai/gpt-oss-120b",
  },
  help_assistant: {
    dataClass: "general", needs: {}, gateway: true, gatewayPreferred: false,
    weight: "light",
    localCapable: true,
    envOverrideVar: "HELP_ASSISTANT_MODEL",
    groqDefaultModel: "openai/gpt-oss-120b",
  },
  pfm_vision: {
    dataClass: "images", needs: { vision: true }, gateway: false, gatewayPreferred: false,
    weight: "heavy",
    localCapable: false,
    envOverrideVar: "PFM_VISION_MODEL",
    groqDefaultModel: "qwen/qwen3.8-27b",
  },
  // Block E2: MirAI looks at a photo the person attached in the Home (only when OCR cannot answer). Never local.
  mirai_vision: {
    dataClass: "images", needs: { vision: true }, gateway: true, gatewaySwitch: "vision", gatewayPreferred: false,
    weight: "heavy",
    localCapable: false,
    envOverrideVar: "MIRAI_VISION_MODEL",
    // Reuse the receipt-OCR model on Groq, but without pinning the task to Groq (the Gateway switch still applies).
    groqModelVar: "PFM_VISION_MODEL",
    groqDefaultModel: "qwen/qwen3.8-27b",
  },
  transcript_analysis: {
    dataClass: "transcripts", needs: { structured: true }, gateway: true, gatewayPreferred: true,
    weight: "heavy",
    localCapable: true,
    // NOTE: setting CHAT_MIRAI_MODEL (even if you only meant to pin
    // MirAI's own chat model) also forces this task to Groq, since any
    // non-empty override in this array is treated as an explicit operator
    // choice — this mirrors the pre-migration fallback chain exactly, it's
    // not new, just newly consequential now that an override means "always
    // Groq" instead of being inert trivia.
    envOverrideVar: ["CHAT_TRANSCRIPT_ANALYSIS_MODEL", "CHAT_MIRAI_MODEL"],
    groqDefaultModel: "openai/gpt-oss-120b",
  },
  ledger_import_text: {
    dataClass: "financial", needs: { structured: true }, gateway: true, gatewayPreferred: true,
    weight: "heavy",
    localCapable: true,
    envOverrideVar: "LEDGER_IMPORT_MODEL",
    envBaseUrlOverrideVar: "LEDGER_IMPORT_BASE_URL",
    groqDefaultModel: "openai/gpt-oss-120b",
  },
};
