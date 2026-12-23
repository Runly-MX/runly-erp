// Operator-facing explanation of a Content Intelligence failure (runly-media-1). `retry` tells the user what reprocessing can do.
const NAMES = { heic: 'HEIC', heif: 'HEIF', avif: 'AVIF', tiff: 'TIFF', bmp: 'BMP', gif: 'GIF', webp: 'WebP', png: 'PNG', jpeg: 'JPEG', pdf: 'PDF', zip: 'ZIP' };
const CAUSES = {
  FORMAT_DISABLED: [f => `El formato ${f ?? 'de este archivo'} está desactivado en esta instalación.`, 'capability'],
  DECODER_UNAVAILABLE: [f => `El procesador instalado no incluye el decodificador de ${f ?? 'este formato'}.`, 'capability'],
  CODEC_UNSUPPORTED: [f => `La imagen ${f ?? ''} usa una compresión que aún no es compatible.`.replace('  ', ' '), 'capability'],
  FORMAT_UNKNOWN: [() => 'El contenido del archivo no corresponde a ningún formato de imagen compatible.', 'damaged'],
  MIME_MISMATCH: [f => `El tipo declarado del archivo no coincide con su contenido real${f ? ` (${f})` : ''}.`, 'damaged'],
  CORRUPT: [() => 'El archivo está dañado o incompleto y no se pudo leer.', 'damaged'],
  DIMENSIONS: [() => 'La imagen supera las dimensiones máximas permitidas para el reconocimiento.', 'limit'],
  MEMORY: [() => 'El procesador se quedó sin memoria con este archivo.', 'resources'],
  TIMEOUT: [() => 'El procesamiento superó el tiempo máximo permitido.', 'resources'],
  ENCRYPTED: [() => 'El documento está protegido o cifrado; no se abre ni se desbloquea.', 'damaged'],
  POLICY: [() => 'La política de la empresa no permite procesar este tipo de archivo.', 'policy'],
};
const RETRY = {
  capability: 'Puede volver a procesarse cuando la instalación incluya esta capacidad; el original no cambia.',
  damaged: 'Volver a procesarlo no cambiará el resultado. El original se conserva y se puede descargar.',
  limit: 'Un administrador puede ampliar los límites de procesamiento.',
  resources: 'Puede reintentarse; si persiste, un administrador puede ajustar los recursos del procesador.',
  policy: 'Un administrador puede cambiar la política de procesamiento.',
};
const LEGACY = { UNSUPPORTED: 'Este archivo no era compatible con el procesador cuando se procesó. Vuelve a reconocerlo para intentarlo con los decodificadores actuales.',
  PARSER: 'No se pudo leer este archivo cuando se procesó. Vuelve a reconocerlo para intentarlo con los decodificadores actuales.',
  LIMIT: RETRY.limit, TIMEOUT: CAUSES.TIMEOUT[0](), RESOURCES: CAUSES.MEMORY[0](), DOWNLOAD: 'No se pudo leer el original del almacenamiento. Inténtalo de nuevo.',
  LEASE_EXPIRED: 'El procesamiento se interrumpió. Inténtalo de nuevo.', POLICY: CAUSES.POLICY[0]() };

export function contentCause(data) {
  if (!data?.errorCode || !['unsupported', 'failed', 'partial'].includes(data.state)) return null;
  const detail = data.errorDetail ?? {};
  const cause = CAUSES[detail.cause];
  if (!cause) return LEGACY[data.errorCode] ? { message: LEGACY[data.errorCode], retry: null } : null;
  return { message: cause[0](NAMES[detail.format] ?? detail.format?.toUpperCase()), retry: RETRY[cause[1]] };
}

// Originals a browser cannot render: the viewer shows the server-made display copy instead.
export function needsDisplayCopy(file, media) {
  if (['heic', 'heif', 'tiff'].includes(media?.format)) return true;
  return /^image\/(heic|heif|heic-sequence|heif-sequence|tiff)$/i.test(file?.mimeType ?? '') || /\.(heic|heif|tiff?)$/i.test(file?.originalName ?? '');
}

// MIME to treat a file as for thumbnails: photos stored as application/octet-stream (OneDrive, iOS "Files") but named
// .heic/.heif/.tiff are images whose thumbnail the server signs from the display copy. null = not an image.
export function thumbMimeType(file) {
  if (String(file?.mimeType ?? '').startsWith('image/')) return file.mimeType;
  return needsDisplayCopy(file) ? 'image/heic' : null;
}
