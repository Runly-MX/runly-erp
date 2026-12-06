// MirAI drawn from the v2 art pack: body layers, one of 8 expressions and the worn pieces, composed inline so the brand color
// (--brand-primary, any color) and the CSS animations of MiraiAvatar keep working. Installed as the renderer of MiraiAvatar,
// so every existing <MiraiAvatar> in Chat, Home and the game gets it with no call-site change.
import { useEffect, useId, useMemo, useState } from "react";
import { cn } from "@runly/ui";
import { miraiAssets } from "../../lib/mirai/index.js";
import { characterInner, characterParts, detailOf } from "../../lib/mirai/character.js";
import "./miraiTiers.css";

export function MiraiCharacter({ size = 40, animated = false, state = "idle", mood = "idle", accessory = null, glasses = null, extra = null, color = null, className, style, title = "MirAI", ...props }) {
  const detail = detailOf(size);
  const uid = useId().replace(/:/g, "");
  const [, setLoaded] = useState(0);
  const plan = characterParts(miraiAssets, { hat: accessory, glasses, extra, mood, micro: false });
  const missingKey = plan.missing.map((m) => `${m.kind}:${m.id}`).join(",");

  // A worn piece loads on first use (the wardrobe is lazy); once in memory it paints synchronously everywhere.
  useEffect(() => {
    if (!missingKey) return undefined;
    let alive = true;
    Promise.all(plan.missing.map((m) => miraiAssets.load(m.kind, m.id))).then(() => alive && setLoaded((n) => n + 1)).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- missingKey is the dependency of `plan.missing`
  }, [missingKey]);

  const partsKey = plan.parts.map((p) => p.id).join(",");
  const inner = useMemo(() => characterInner(plan.parts, uid), [partsKey, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-label={title}
      data-state={state}
      data-mood={mood}
      data-detail={detail}
      className={cn("shrink-0", `mirai-tier-${detail}`, size <= 24 && "mirai-tier-tiny", (animated || state !== "idle") && "mirai-avatar-animated", className)}
      style={color ? { "--brand-primary": color, ...style } : style}
      {...props}
    >
      <g className="mirai-tilt"><g className="mirai-body" dangerouslySetInnerHTML={{ __html: inner }} /></g>
    </svg>
  );
}
