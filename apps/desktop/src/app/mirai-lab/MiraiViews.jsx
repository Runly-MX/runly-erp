// Experimental renderers for the first MirAI art pack (Home 2.2 U2). They live in the lab, not in @runly/ui, until the
// comparison picks the definitive implementation. The original MiraiAvatar is untouched.
import { useEffect, useId, useState } from "react";
import { miraiAssets, loadArtPack } from "../../lib/mirai/index.js";
import { composeLayers } from "../../lib/mirai/compose.js";
import { colorIdOf } from "../../lib/mirai/corePack.js";

const LAYERS = ["orbit-back", "orb", "shine", "orbit-front", "visor", "spark"];

// Layered SVG: the six layers plus the chosen expression, composed inline (CSS variable keeps the brand color live).
export function MiraiLayered({ color = "#7c3aed", mood = "idle", size = 120, title = "MirAI" }) {
  const uid = useId().replace(/:/g, "");
  const [markup, setMarkup] = useState("");
  useEffect(() => {
    let alive = true;
    (async () => {
      await loadArtPack("core");
      const wanted = [...LAYERS.map((id) => ["layer", id]), ["mood", miraiAssets.has("mood", mood) ? mood : "idle"]];
      const svgs = await Promise.all(wanted.map(([kind, id]) => miraiAssets.load(kind, id)));
      if (!alive) return;
      setMarkup(composeLayers(wanted.map(([kind, id], i) => ({ id: `${kind}-${id}`, order: miraiAssets.get(kind, id).order, svg: svgs[i] })), { uid, color, title }));
    })().catch(() => alive && setMarkup(""));
    return () => { alive = false; };
  }, [mood, color, uid, title]);
  return <span role="img" aria-label={title} style={{ width: size, height: size, display: "inline-block" }} className="[&>svg]:block [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: markup }} />;
}

// Rendered illustration: the smallest file that stays sharp at this size (40 / 136 png, 512 webp), 8 brand colors only.
export function MiraiRendered({ color = "#7c3aed", size = 120, title = "MirAI" }) {
  const id = colorIdOf(color);
  const [url, setUrl] = useState(null);
  const tier = size <= 48 ? 40 : size <= 150 ? 136 : 512;
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (!id) return undefined;
    (async () => {
      await loadArtPack("core");
      const u = await miraiAssets.get("variant", id).urls[tier]();
      if (alive) setUrl(u);
    })().catch(() => {});
    return () => { alive = false; };
  }, [id, tier]);
  if (!id) return <span style={{ width: size, height: size }} className="inline-flex items-center justify-center rounded-md border border-dashed text-[10px] text-[hsl(var(--muted-foreground))]">sin variante</span>;
  return <img src={url ?? undefined} alt={title} width={size} height={size} decoding="async" draggable={false} style={{ width: size, height: size, opacity: url ? 1 : 0 }} />;
}
