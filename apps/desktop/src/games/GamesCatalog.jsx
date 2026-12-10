// The Runly Games catalog dialog (/jugar, five taps on MirAI). Lazy: its code and the Orbit cover load only when it opens.
import { useEffect, useMemo, useState } from "react";
import { Gamepad2, Trophy } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, MiraiAvatar } from "@runly/ui";
import { useMiraiCostume } from "../lib/miraiCostume";
import { useAuth } from "../auth/AuthProvider";
import { useActiveCompany } from "../company/ActiveCompanyProvider";
import orbitCover from "../assets/games/orbit/branding/catalog.webp";
import { serverAccessGames, visibleGames } from "./catalog.js";
import GameSoundControls from "./shared/GameSoundControls.jsx";

// Runly Bump cover (Premium Master Bundle slot A1, docs/games/RUNLY_BUMP_ART_INVENTORY.md): a one-file glob, so only URLs
// enter this chunk and the image is fetched when the card shows; with no file the MirAI avatar stays.
// Brand Assets Pack V1 icon + compact wordmark for the provisional Bump card (URLs only; fetched when the card shows).
const bumpBrandFiles = Object.fromEntries(Object.entries(import.meta.glob("../assets/games/bump/brand/{icon-128,icon-256,logo-compact-low}.webp", { eager: true, query: "?no-inline", import: "default" })).map(([p, u]) => [p.split("/").pop().replace(".webp", ""), u]));
const bumpBrand = { icon: bumpBrandFiles["icon-128"], iconSet: bumpBrandFiles["icon-256"] ? `${bumpBrandFiles["icon-128"]} 128w, ${bumpBrandFiles["icon-256"]} 256w` : undefined, wordmark: bumpBrandFiles["logo-compact-low"] };
const bumpCovers = Object.fromEntries(Object.entries(import.meta.glob("../assets/games/bump/brand/catalog-cover-*.webp", { eager: true, query: "?no-inline", import: "default" })).map(([p, u]) => [p.includes("-low") ? "low" : "high", u]));

function Cover({ id, costume }) {
  const [coverFailed, setCoverFailed] = useState(false);
  if (id === "orbit") return <img src={orbitCover} alt="" className="h-full w-full object-cover" draggable={false} />;
  // A05 cover (1280x800 / 640x400, compact logo already in the art, so nothing is laid over it). srcset picks by card
  // width and DPR; a failed load falls back to the composition below.
  if (id === "bump" && bumpCovers.high && !coverFailed) return <img src={bumpCovers.high} srcSet={bumpCovers.low ? `${bumpCovers.low} 640w, ${bumpCovers.high} 1280w` : undefined} sizes="(min-width: 640px) 360px, 92vw" alt="" className="h-full w-full object-cover" draggable={false} decoding="async" onError={() => setCoverFailed(true)} data-testid="bump-cover" />;
  // Fallback: a CSS composition of the official icon and compact wordmark over the brand palette (data-provisional).
  if (id === "bump" && bumpBrand.icon) return (
    <div className="flex h-full w-full items-center justify-center gap-3 bg-[radial-gradient(120%_90%_at_30%_20%,#20b8ff_0%,#9b59ef_48%,#3b0767_100%)]" data-provisional="bump-cover" data-testid="bump-cover-provisional">
      <img src={bumpBrand.icon} srcSet={bumpBrand.iconSet} sizes="96px" alt="" className="h-24 w-24 drop-shadow-[0_6px_14px_rgba(20,0,50,0.45)]" draggable={false} decoding="async" />
      {bumpBrand.wordmark && <img src={bumpBrand.wordmark} alt="" className="h-auto w-[44%] max-w-[180px] drop-shadow-[0_6px_14px_rgba(20,0,50,0.45)]" draggable={false} decoding="async" />}
    </div>
  );
  return (
    <div className="flex h-full w-full items-center justify-center bg-[#0f1226]">
      <MiraiAvatar size={72} color={costume.color} hat={costume.hat} glasses={costume.glasses} extra={costume.extra} />
    </div>
  );
}

export default function GamesCatalog({ onPick, onClose }) {
  const costume = useMiraiCostume();
  const { userProfile, session } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  // Founder Preview: a Labs game the server lets this person open (asked only now, never at Runly start).
  const [granted, setGranted] = useState({});
  useEffect(() => { let alive = true; serverAccessGames(session?.access_token).then((g) => { if (alive) setGranted(g); }); return () => { alive = false; }; }, [session?.access_token, activeCompanyId]);
  const games = useMemo(() => visibleGames(granted), [granted]);
  const bests = useMemo(() => Object.fromEntries(games.map((g) => [g.id, g.best({ companyId: activeCompanyId, userId: userProfile?.id })])), [games, activeCompanyId, userProfile?.id]);
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader icon={Gamepad2}>
          <DialogTitle>Juegos de MirAI</DialogTitle>
          <DialogDescription>Un respiro entre tareas. Tus récords se guardan solo en este dispositivo.</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-3 sm:grid-cols-2" data-testid="games-catalog">
          {games.map((g) => (
            <li key={g.id}>
              <button
                type="button"
                onClick={() => onPick(g.id)}
                data-testid={`game-${g.id}`}
                className="group flex w-full cursor-pointer flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] text-left transition-colors hover:border-(--brand-primary)/60 focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45 focus-visible:outline-none"
              >
                <span className="relative block aspect-[16/10] w-full overflow-hidden">
                  <Cover id={g.id} costume={costume} />
                  {g.tag && <span className="absolute top-2 left-2 rounded-md bg-black/55 px-2 py-0.5 text-xs font-semibold text-white">{g.tag}</span>}
                </span>
                <span className="flex flex-col gap-1 p-3">
                  <span className="font-semibold">{g.title}</span>
                  <span className="text-sm text-[hsl(var(--muted-foreground))]">{g.tagline}</span>
                  <span className="text-xs text-[hsl(var(--muted-foreground))]">{g.controls}</span>
                  {(!g.lab || g.bestLabel) && <span className="mt-1 flex items-center gap-1.5 text-xs" data-testid={`best-${g.id}`}>
                    <Trophy size={13} aria-hidden className="text-[hsl(var(--muted-foreground))]" />
                    {bests[g.id] > 0 ? <>{g.bestLabel ?? "Tu récord"}: <span className="font-semibold tabular-nums">{bests[g.id].toLocaleString("es-MX")}</span></> : <span className="text-[hsl(var(--muted-foreground))]">Sin récord todavía</span>}
                  </span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <section className="rounded-xl border border-[hsl(var(--border))] p-3" aria-label="Sonido de los juegos">
          <GameSoundControls id="games-sound" kinds={["music", "effects"]} />
        </section>
      </DialogContent>
    </Dialog>
  );
}
