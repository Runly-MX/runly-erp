// Block E2: the photos MirAI may look at in a turn: the latest images attached in this conversation that this tab
// still has (attachments never leave the browser by themselves), downscaled. At most two; none after a reload.
import { downscaleImage } from "../../../lib/universal/query/imageDownscale";
import { filesFor } from "./tabFiles";

export const latestImageRefs = (items, max = 2) => items
  .filter((m) => m.role === "user" && m.home?.kind === "attachments")
  .flatMap((m) => m.home.files.filter((f) => f.fileKind === "image").map((f) => ({ refId: f.refId, name: f.name })))
  .slice(-max);

export async function liveImagesOf(items) {
  const out = [];
  for (const ref of latestImageRefs(items)) {
    const file = filesFor([ref.refId])?.[0]?.file;
    const img = file ? await downscaleImage(file).catch(() => null) : null;
    if (img) out.push({ refId: ref.refId, name: ref.name.slice(0, 200), ...img });
  }
  return out;
}
