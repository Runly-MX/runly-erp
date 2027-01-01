// Pure helpers for photo order and cover of a record's attachments.

export function moveItem(list, from, to) {
  const next = [...list];
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const reorderPayload = (items) => items.map((item, index) => ({ id: item.associationId, sortOrder: index }));

// Puts the reordered items into the slots they already occupied; the rest stays.
export function applyOrder(items, payload) {
  const order = new Map(payload.map((entry) => [entry.id, entry.sortOrder]));
  const moved = items
    .filter((item) => order.has(item.associationId))
    .sort((a, b) => order.get(a.associationId) - order.get(b.associationId))
    .map((item) => ({ ...item, sortOrder: order.get(item.associationId) }));
  let next = 0;
  return items.map((item) => (order.has(item.associationId) ? moved[next++] : item));
}

// Gallery order: cover first, then the list's own order. `declaredId` is the
// record's image field, which may lag behind the attachments.
export function orderPhotos(images, declaredId = null) {
  let cover = images.find((file) => file.isCover);
  if (!cover && declaredId) {
    const own = images.find((file) => file.fileAssetId === declaredId);
    if (!own) cover = { id: declaredId, fileAssetId: declaredId, originalName: "Imagen", mimeType: "image/*", external: true };
    // A saved order outranks a declared image that was only the old default.
    else if (!images.some((file) => file.sortOrder > 0)) cover = own;
  }
  return cover ? [cover, ...images.filter((file) => file.fileAssetId !== cover.fileAssetId)] : images;
}

// A thumbnail dropped in the record gallery. With covers, first photo = cover, so
// any move from or to position 0 renames it. `external` (a declared image that is
// not attached) never moves; a photo dropped on it replaces it.
export function galleryDrop(files, from, to, hasCover) {
  const source = files[from];
  const target = files[to];
  if (from === to || !source || !target || source.external || (target.external && !hasCover)) return null;
  let next = moveItem(files, from, to);
  let cover = null;
  if (hasCover && (from === 0 || to === 0)) {
    next = next.filter((file) => !file.external).map((file) => ({ ...file, isCover: false }));
    cover = next[0];
    cover.isCover = true;
  }
  const order = reorderPayload(next.filter((file) => !file.external).map((file) => ({ associationId: file.id })));
  return { files: next, cover, order };
}

// `label` is config.coverLabel, e.g. "Foto de perfil".
export function coverTexts(label) {
  if (!label) return { action: "Usar como portada", pill: "Portada" };
  const word = String(label).trim().split(/\s+/).pop();
  return {
    action: `Usar como ${String(label).toLowerCase()}`,
    pill: word.charAt(0).toUpperCase() + word.slice(1),
  };
}
