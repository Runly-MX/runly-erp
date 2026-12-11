// The Runly Games catalog: a page at /app/juegos (the /jugar command, five taps on MirAI and the palette all navigate there, so
// a reload stays in the games). Lazy: its code and the Orbit cover load only when the route opens.
import { useEffect, useMemo, useState } from "react";
import { Gamepad2, Trophy, Volume2 } from "lucide-react";
import { MiraiAvatar, PageHeader, SectionCard } from "@runly/ui";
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
  // Saltos (and any game without art): the MirAI mark over a brand gradient with orange platforms.
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[radial-gradient(120%_100%_at_50%_0%,#3a2a8c_0%,#1b1f4d_55%,#0f1226_100%)]">
      <span aria-hidden className="absolute bottom-6 left-[12%] h-2.5 w-16 rounded-md bg-orange-400/90" />
      <span aria-hidden className="absolute bottom-14 right-[14%] h-2.5 w-20 rounded-md bg-orange-300/80" />
      <span aria-hidden className="absolute top-8 left-[18%] h-2.5 w-12 rounded-md bg-orange-500/70" />
      <MiraiAvatar size={96} color={costume.color} hat={costume.hat} glasses={costume.glasses} extra={costume.extra} />
    </div>
  );
}

export default function GamesCatalog({ onPick }) {
  const costume = useMiraiCostume();
  const { userProfile, session } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  // Founder Preview: a Labs game the server lets this person open (asked only now, never at Runly start).
  const [granted, setGranted] = useState({});
  useEffect(() => { let alive = true; serverAccessGames(session?.access_token).then((g) => { if (alive) setGranted(g); }); return () => { alive = false; }; }, [session?.access_token, activeCompanyId]);
  const games = useMemo(() => visibleGames(granted), [granted]);
  const bests = useMemo(() => Object.fromEntries(games.map((g) => [g.id, g.best({ companyId: activeCompanyId, userId: userProfile?.id })])), [games, activeCompanyId, userProfile?.id]);
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 sm:p-6" data-testid="games-page">
      <PageHeader eyebrow="Runly Games" title="Juegos" description="Un respiro entre tareas. Tus récords se guardan solo en este dispositivo." />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="games-catalog">
        {games.map((g) => (
          <li key={g.id} className="flex">
            <button
              type="button"
              onClick={() => onPick(g.id)}
              data-testid={`game-${g.id}`}
              className="group flex w-full cursor-pointer flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] text-left transition-colors hover:border-(--brand-primary)/60 focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45 focus-visible:outline-none"
            >
              <span className="relative block aspect-[16/10] w-full overflow-hidden">
                <Cover id={g.id} costume={costume} />
                {g.tag && <span className="absolute top-3 left-3 rounded-md bg-black/60 px-2 py-0.5 text-xs font-semibold text-white">{g.tag}</span>}
              </span>
              <span className="flex flex-1 flex-col gap-2 p-4">
                <span className="text-base font-semibold">{g.title}</span>
                <span className="text-sm text-[hsl(var(--muted-foreground))]">{g.tagline}</span>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">{g.controls}</span>
                {(!g.lab || g.bestLabel) && <span className="mt-auto flex items-center gap-1.5 border-t border-[hsl(var(--border))] pt-3 text-xs" data-testid={`best-${g.id}`}>
                  <Trophy size={13} aria-hidden className="text-[hsl(var(--muted-foreground))]" />
                  {bests[g.id] > 0 ? <>{g.bestLabel ?? "Tu récord"}: <span className="font-semibold tabular-nums">{bests[g.id].toLocaleString("es-MX")}</span></> : <span className="text-[hsl(var(--muted-foreground))]">Sin récord todavía</span>}
                </span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <SectionCard title="Sonido de los juegos" icon={Volume2} description="Se aplica a todos los juegos.">
        <GameSoundControls id="games-sound" kinds={["music", "effects"]} description="Activa o silencia música y efectos." />
      </SectionCard>
    </div>
  );
}
