// Renderers compared in the MirAI Lab. "classic" is the avatar as it was before v2; "v2" is the layered art pack through
// the installed renderer; "rendered" is the flat illustration of the first package (reference only).
import { useEffect, useState } from "react";
import { MiraiAvatar } from "@runly/ui";
import { miraiAssets, loadArtPack } from "../../lib/mirai/index.js";
import { colorIdOf } from "../../lib/mirai/corePack.js";

export const Classic = (props) => <MiraiAvatar classic {...props} />;
export const V2 = (props) => <MiraiAvatar {...props} />;

export function Rendered({ color = "#7c3aed", size = 120, title = "MirAI" }) {
  const id = colorIdOf(color);
  const [url, setUrl] = useState(null);
  const tier = size <= 48 ? 40 : size <= 150 ? 136 : 512;
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (!id) return undefined;
    (async () => { await loadArtPack("core"); const u = await miraiAssets.get("variant", id).urls[tier](); if (alive) setUrl(u); })().catch(() => {});
    return () => { alive = false; };
  }, [id, tier]);
  if (!id) return <span style={{ width: size, height: size }} className="inline-flex items-center justify-center rounded-md border border-dashed text-[10px] text-[hsl(var(--muted-foreground))]">sin variante</span>;
  return <img src={url ?? undefined} alt={title} width={size} height={size} decoding="async" draggable={false} style={{ width: size, height: size, opacity: url ? 1 : 0 }} />;
}
