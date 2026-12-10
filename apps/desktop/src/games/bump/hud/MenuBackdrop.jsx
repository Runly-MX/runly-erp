// Runly Bump menu backdrop (A2) and its optional parallax front layer (A2b), behind every menu screen (menu, setup,
// together, lobby, statistics, settings). One orientation and one tier are requested, picked from the viewport and the
// quality's DPR cap; both images are laid out with object-fit cover (never stretched). The front layer drifts at most
// 12 CSS px with a compositor-only transform animation, never follows the pointer, ignores input and is not rendered
// (so not requested) with reduced motion. Unmounted during a match, so nothing animates while the menu is hidden.
// A missing or failed file leaves the navy gradient of .bump-backdrop.
import { useEffect, useState } from "react";
import { backdropChoice } from "../catalog.js";
import { artUrl } from "../brand.js";

const viewport = () => [globalThis.innerWidth ?? 1280, globalThis.innerHeight ?? 720, globalThis.devicePixelRatio ?? 1];

export default function MenuBackdrop({ quality = "standard", reduced, dim = "menu" }) {
  const [vp, setVp] = useState(viewport);
  useEffect(() => {
    let raf = 0;
    const onResize = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setVp(viewport())); };
    globalThis.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); globalThis.removeEventListener("resize", onResize); };
  }, []);
  const { orientation, tier } = backdropChoice(vp[0], vp[1], vp[2], quality);
  const back = artUrl("A2", tier, orientation);
  const front = reduced ? null : artUrl("A2b", tier, orientation);
  const [failed, setFailed] = useState(false);
  return (
    <div className="bump-backdrop pointer-events-none absolute inset-0" aria-hidden data-testid="bump-backdrop" data-orientation={orientation} data-tier={tier}>
      {back && <img src={back} alt="" className="bump-backdrop-img" decoding="async" draggable={false} />}
      {front && !failed && <img src={front} alt="" className={`bump-backdrop-front bump-backdrop-front-${orientation}`} decoding="async" draggable={false} onError={() => setFailed(true)} data-testid="bump-backdrop-front" />}
      <div className={`bump-backdrop-scrim bump-backdrop-scrim-${dim}`} />
    </div>
  );
}
