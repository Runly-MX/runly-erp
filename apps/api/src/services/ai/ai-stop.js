// MI01-A: additive diagnostics. Legacy failure/status still drive routing and public consumers.
export const STOP_REASONS = Object.freeze(['completed', 'context_window', 'request_input', 'operation_input', 'output_limit',
  'tool_round_limit', 'tool_limit', 'monthly_budget', 'operation_budget', 'provider_credits', 'rate', 'provider_unavailable',
  'unsupported_capability', 'payload_too_large', 'timeout', 'cancelled', 'privacy_restricted', 'permission_denied',
  'configuration_error', 'invalid_request', 'internal_error', 'provider_budget', 'invalid_response']);
const RETRYABLE = new Set(['rate', 'provider_unavailable', 'timeout']);
const RECOVERABLE = new Set([...RETRYABLE, 'context_window', 'request_input', 'operation_input', 'payload_too_large', 'output_limit', 'invalid_response']);
const LEGACY_FALLBACK = new Set(['invalid_response', 'rate', 'provider_unavailable', 'timeout', 'monthly_budget', 'operation_budget', 'provider_credits', 'provider_budget']);
const NUMBERS = ['resetMs', 'round', 'estimatedInputTokens', 'reservedOutputTokens', 'operationInputUsed', 'operationInputRemaining',
  'applicableLimit', 'reductionNeededTokens'];
const STAGES = new Set(['admission', 'classification', 'chat', 'vision', 'tools', 'retrieval', 'final', 'transport', 'routing']);
const ORIGINS = new Set(['admission', 'provider', 'policy', 'execution', 'configuration']);
const PROVIDERS = new Set(['groq', 'ollama', 'gateway']);
const TASKS = new Set(['mirai_chat', 'mirai_classify', 'mirai_vision', 'mirai_web', 'builder_draft', 'help_assistant', 'pfm_vision', 'transcript_analysis', 'ledger_import_text']);

export function stopDiagnostic(reason, fields = {}) {
  const stopReason = STOP_REASONS.includes(reason) ? reason : 'internal_error';
  const out = { v: 1, stopReason, stage: STAGES.has(fields.stage) ? fields.stage : 'admission',
    origin: ORIGINS.has(fields.origin) ? fields.origin : 'execution', recoverable: RECOVERABLE.has(stopReason),
    retryable: RETRYABLE.has(stopReason) && fields.partialResultsAvailable !== true,
    fallbackEligible: (typeof fields.fallbackEligible === 'boolean' ? fields.fallbackEligible : LEGACY_FALLBACK.has(stopReason)) && fields.partialResultsAvailable !== true,
    partialResultsAvailable: fields.partialResultsAvailable === true };
  if (PROVIDERS.has(fields.provider)) out.provider = fields.provider;
  if (TASKS.has(fields.task)) out.task = fields.task;
  for (const k of NUMBERS) if (Number.isFinite(fields[k]) && fields[k] >= 0) out[k] = Math.ceil(fields[k]);
  return out;
}

export function reasonOf(err) {
  if (STOP_REASONS.includes(err?.stop?.stopReason)) return err.stop.stopReason;
  if (err?.name === 'BudgetError') return ['no-budget', 'unbounded', 'no-company'].includes(err.reason) ? 'configuration_error' : 'monthly_budget';
  return ({ rate: 'rate', timeout: 'timeout', cancelled: 'cancelled', privacy: 'privacy_restricted', forbidden: 'permission_denied',
    auth: 'configuration_error', credits: 'provider_credits', budget: 'monthly_budget', unavailable: 'provider_unavailable',
    'company-disabled': 'configuration_error', 'no-company': 'permission_denied', model: 'unsupported_capability',
    invalid: 'invalid_request', server: 'provider_unavailable', network: 'provider_unavailable', stream: 'provider_unavailable' })[err?.failure]
    ?? (err?.status === 403 ? 'permission_denied' : err?.status === 429 ? 'rate' : err?.status === 499 ? 'cancelled' : 'internal_error');
}

// Inspect bounded provider detail only to classify; never retain it in a diagnostic or public error.
export function providerStopReason(status, detail = '') {
  const s = String(detail).slice(0, 600);
  if (status === 413) return 'payload_too_large'; // Ambiguous: not necessarily a model window.
  if (status === 400 && /context[_ -]length[_ -]exceeded|maximum context length|context window|too many (input )?tokens/i.test(s)) return 'context_window';
  if (status === 400 && /(?:tools?|function calling|images?|vision).{0,70}(?:not supported|unsupported|not support)|(?:not supported|unsupported|not support).{0,70}(?:tools?|images?|vision)/i.test(s)) return 'unsupported_capability';
  if (status === 400 && /no_zdr|zero.?data/i.test(s)) return 'privacy_restricted';
  if (status === 402) return /budget|quota|limit/i.test(s) && !/credits/i.test(s) ? 'provider_budget' : 'provider_credits';
  if (status === 403) return /budget|quota|limit/i.test(s) ? 'provider_budget' : 'permission_denied';
  return status === 429 ? 'rate' : status >= 500 ? 'provider_unavailable' : status === 401 ? 'configuration_error'
    : status === 404 ? 'unsupported_capability' : 'invalid_request';
}

const TEXT = {
  context_window: 'El modelo seleccionado no puede procesar toda esta información en una sola solicitud.',
  request_input: 'La información supera el límite configurado para una solicitud. Reduce el contenido secundario.',
  operation_input: 'No fue posible procesar toda la información dentro del límite de esta operación.',
  output_limit: 'La respuesta alcanzó su límite de extensión y puede estar incompleta.',
  invalid_response: 'El modelo respondió vacío o en un formato que no se pudo usar. Inténtalo de nuevo o reformula la petición.',
  tool_round_limit: 'No fue posible terminar la consulta dentro del número de pasos permitido.',
  tool_limit: 'La consulta alcanzó el límite de herramientas permitido.',
  monthly_budget: 'Se alcanzó el presupuesto de IA configurado. Las consultas exactas de Runly siguen disponibles.',
  operation_budget: 'Esta operación alcanzó el presupuesto de IA que tenía reservado.',
  provider_credits: 'El servicio de IA no tiene saldo disponible. Las consultas exactas de Runly siguen disponibles.',
  provider_budget: 'El proveedor de IA alcanzó su cuota (por ejemplo, el límite diario de tokens) y se restablece solo con el tiempo. Las consultas exactas de Runly siguen disponibles.',
  rate: 'El servicio de IA está temporalmente saturado. Espera un momento antes de volver a preguntar.',
  provider_unavailable: 'El servicio de IA no está disponible en este momento.',
  unsupported_capability: 'El modelo seleccionado no puede procesar ese tipo de contenido o herramientas.',
  payload_too_large: 'La solicitud o el archivo supera el tamaño admitido por el servicio de IA.',
  timeout: 'Se agotó el tiempo para completar la operación.', cancelled: 'La operación fue cancelada.',
  privacy_restricted: 'La política de privacidad no permite procesar esta información con el proveedor seleccionado.',
  permission_denied: 'No existen permisos suficientes para completar esta operación.',
  configuration_error: 'La configuración de IA no permite completar esta operación. Un administrador puede revisarla.',
  invalid_request: 'El servicio de IA no pudo procesar la solicitud.', internal_error: 'No fue posible completar la operación.',
};
const waitText = (ms) => (ms >= 3600000 ? `${Math.round(ms / 360000) / 10} h` : `${Math.max(1, Math.round(ms / 60000))} min`);
export const stopText = (stop) => `${TEXT[stop?.stopReason] ?? TEXT.internal_error}${stop?.stopReason === 'provider_budget' && stop.resetMs ? ` Según el proveedor, se restablece en unas ${waitText(stop.resetMs)}.` : ''}${stop?.partialResultsAvailable ? ' Se encontraron resultados; siguen disponibles aunque no se pudo completar el resumen.' : ''}`;
export const publicStop = (stop) => ({ stopReason: stop.stopReason, partialResultsAvailable: stop.partialResultsAvailable });
export const abortReason = signal => signal?.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
export class AiStopError extends Error {
  constructor(reason, fields = {}) {
    const stop = stopDiagnostic(reason, fields);
    super(stopText(stop)); this.name = 'AiStopError'; this.stop = stop;
    this.status = reason === 'cancelled' ? 499 : reason === 'privacy_restricted' || reason === 'permission_denied' ? 403 : 422;
    this.failure = reason === 'privacy_restricted' ? 'privacy' : reason === 'cancelled' ? 'cancelled' : 'invalid';
    this.attempts = 0;
  }
}
