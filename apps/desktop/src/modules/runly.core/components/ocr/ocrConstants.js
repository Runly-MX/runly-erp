// Copy and field metadata for the OCR (Content Intelligence) settings tab.
// Ranges mirror apps/api/src/services/content-intelligence/policy.js.

export const PROFILES = [
  { value: 'OFF', label: 'Desactivado', hint: 'No se procesa ningún archivo.' },
  { value: 'LIGHT', label: 'Ligero', hint: 'Solo extrae el texto digital de los documentos, sin OCR automático. Un trabajo a la vez.' },
  { value: 'SMART', label: 'Inteligente', hint: 'Texto digital y OCR automático de imágenes y PDF escaneados. Recomendado.' },
  { value: 'DEDICATED', label: 'Dedicado', hint: 'Igual que Inteligente, pensado para un worker con recursos propios y más volumen.' },
  { value: 'CUSTOM', label: 'Personalizado', hint: 'OCR automático con los límites que definas en Presupuestos y límites.' },
];

export const QUALITIES = [
  { value: 'fast', label: 'Rápido' },
  { value: 'balanced', label: 'Equilibrado' },
  { value: 'accurate', label: 'Alta precisión' },
];

export const QUALITY_HINTS = {
  fast: 'Prioriza la velocidad. Útil para volúmenes grandes de documentos limpios.',
  balanced: 'Buen equilibrio entre velocidad y exactitud para la mayoría de los archivos.',
  accurate: 'Más lento y requiere al menos 384 MiB por trabajo. No garantiza mejor exactitud en todos los documentos.',
};

export const LANGUAGE_NAMES = { spa: 'español', eng: 'inglés', por: 'portugués', fra: 'francés', deu: 'alemán', ita: 'italiano' };

export const TOGGLE_GROUPS = [
  {
    title: 'Qué se procesa',
    items: [
      ['digitalExtraction', 'Extraer texto digital', 'Lee el texto incrustado en PDF y documentos de Office, sin OCR.'],
      ['imageOcr', 'OCR de imágenes', 'Reconoce el texto en fotos y capturas de pantalla.'],
      ['pdfOcr', 'OCR de PDF escaneados', 'Reconoce el texto en páginas escaneadas que no tienen texto digital.'],
    ],
  },
  {
    title: 'Cuándo se procesa',
    items: [
      ['automaticProcessing', 'Procesar archivos nuevos', 'Cada archivo que se sube entra a la cola automáticamente.'],
      ['autoOcr', 'OCR automático', 'Aplica OCR sin intervención cuando el archivo no trae texto digital.'],
      ['manualOcr', 'Permitir OCR manual', 'Las personas pueden pedir el reconocimiento desde el visor de archivos.'],
      ['historical', 'Autorizar indexación histórica', 'Permite recorrer los archivos subidos antes de activar el OCR.'],
    ],
  },
  {
    title: 'Búsqueda y control',
    items: [
      ['searchEnabled', 'Buscar en el texto reconocido', 'Incluye los resultados del OCR en la búsqueda de Archivos.'],
      ['paused', 'Pausar procesamiento', 'Detiene la cola sin perder la configuración ni los resultados.'],
    ],
  },
];

const MIB = 1048576;

// [key, label, min, max, suffix, toView, fromView]: the API stores raw units; some read better scaled.
export const LIMIT_GROUPS = [
  {
    title: 'Rendimiento del worker',
    fields: [
      ['concurrency', 'Trabajos simultáneos', 1, 4],
      ['threads', 'Hilos por trabajo', 1, 4],
      ['memoryMiB', 'Memoria por trabajo', 128, 4096, 'MiB'],
      ['cpuBudgetPercent', 'Presupuesto de CPU', 10, 100, '%'],
      ['timeoutSeconds', 'Tiempo máximo por trabajo', 10, 900, 's'],
      ['retries', 'Intentos máximos', 1, 5],
    ],
  },
  {
    title: 'Límites por archivo',
    fields: [
      ['maxFileBytes', 'Tamaño máximo', 0.01, 64, 'MiB', (v) => +(v / MIB).toFixed(2), (v) => Math.max(1024, Math.round(v * MIB))],
      ['maxPages', 'Páginas por documento', 1, 200, 'pág.'],
      ['maxPixels', 'Resolución máxima', 0.1, 40, 'MP', (v) => +(v / 1e6).toFixed(1), (v) => Math.round(v * 1e6)],
    ],
  },
  {
    title: 'Cola y retención',
    fields: [
      ['maxPending', 'Archivos pendientes máximos', 1, 1000],
      ['dailyProcessingSeconds', 'Procesamiento diario por empresa', 1, 1440, 'min', (v) => Math.round(v / 60), (v) => Math.round(v * 60)],
      ['retentionDays', 'Retención de resultados', 1, 3650, 'días'],
    ],
  },
];

export const OPERATIONAL = {
  disabled: ['Desactivado', 'neutral'],
  'not-installed': ['Worker no instalado', 'warning'],
  disconnected: ['Worker desconectado', 'warning'],
  'paused-manual': ['Pausado manualmente', 'neutral'],
  'outside-schedule': ['Fuera del horario autorizado', 'neutral'],
  'worker-error': ['Error de recursos del worker', 'danger'],
  'paused-resources': ['Pausado por recursos', 'warning'],
  operational: ['Operativo', 'success'],
};

export const STATES = {
  pending: 'Pendientes', processing: 'Procesando', done: 'Texto disponible', partial: 'Parciales',
  empty: 'Sin texto', failed: 'Fallidos', unsupported: 'Omitidos', cancelled: 'Cancelados',
};

export const BACKFILL_STATES = { running: 'en curso', paused: 'en pausa', cancelled: 'cancelado', done: 'terminado' };

export const BACKFILL_MODES = [
  { value: 'all', label: 'Todos los elegibles' },
  { value: 'never', label: 'Nunca procesados' },
  { value: 'failed', label: 'Fallidos' },
  { value: 'lowQuality', label: 'Confianza baja' },
  { value: 'oldEngine', label: 'Motor anterior' },
];

export const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
export const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

export const mib = (bytes) => `${Math.round(bytes / MIB)} MiB`;
export const LANGUAGE_RE = /^[a-z_]{2,16}$/;
export const MIME_RE = /^(image|text|application)\/[a-z0-9.+-]+$/;
