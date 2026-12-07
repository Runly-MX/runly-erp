// Block E2: a photo attached in the Home, prepared for MirAI to look at: longest side 1280 px, JPEG, 1.5 MB at most.
// Runs in the browser; the original never leaves the tab. Formats the browser cannot decode (HEIC on most browsers)
// return null: those still go through OCR.
export const MAX_SIDE = 1280;
export const MAX_BYTES = 1.5 * 1024 * 1024;

export const fitSize = (w, h, max = MAX_SIDE) => {
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
};

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

export async function downscaleImage(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; }
  const { width, height } = fitSize(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  for (const quality of [0.85, 0.72, 0.6, 0.45]) {
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (blob && blob.size <= MAX_BYTES) return { mime: "image/jpeg", data: await toBase64(blob) };
  }
  return null;
}
