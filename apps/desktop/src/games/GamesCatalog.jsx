// The Runly Games catalog: a page at /app/juegos (the /jugar command, five taps on MirAI and the palette all navigate there, so
// a reload stays in the games). Lazy: its code and the Orbit cover load only when the route opens.
import { useMemo } from "react";
import { Trophy, Volume2 } from "lucide-react";
import { Button, MiraiAvatar, PageHeader, Popover, PopoverContent, PopoverTrigger } from "@runly/ui";
import { useMiraiCostume } from "../lib/miraiCostume";
import { useAuth } from "../auth/AuthProvider";
import { useActiveCompany } from "../company/ActiveCompanyProvider";
import orbitCover from "../assets/games/orbit/branding/catalog.webp";
import GameSoundControls from "./shared/GameSoundControls.jsx";

function Cover({ id, costume }) {
  if (id === "orbit") return <img src={orbitCover} alt="" className="h-full w-full object-cover" draggable={false} />;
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

export default function GamesCatalog({ onPick, games: visible }) {
  const costume = useMiraiCostume();
  const { userProfile } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const games = visible;
  const bests = useMemo(() => Object.fromEntries(games.map((g) => [g.id, g.best({ companyId: activeCompanyId, userId: userProfile?.id })])), [games, activeCompanyId, userProfile?.id]);
  return (
    <div className="relative isolate min-h-full overflow-hidden" data-testid="games-page">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_50%_at_15%_0%,hsl(var(--primary)/0.14),transparent_70%),radial-gradient(50%_45%_at_90%_10%,rgba(155,89,239,0.14),transparent_70%)]" />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 sm:p-6">
        <PageHeader
          title="Runly Games"
          description="Un respiro entre tareas. Tus récords se guardan solo en este dispositivo."
          actions={
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline" size="sm" data-testid="games-sound-button"><Volume2 size={15} aria-hidden /> Sonido</Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 p-4" aria-label="Sonido de los juegos">
                <GameSoundControls id="games-sound" kinds={["music", "effects"]} description="Música y efectos de todos los juegos." />
              </PopoverContent>
            </Popover>
          }
        />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="games-catalog">
          {games.map((g) => (
            <li key={g.id} className="flex">
              <button
                type="button"
                onClick={() => onPick(g.id)}
                data-testid={`game-${g.id}`}
                className="glass group flex w-full cursor-pointer flex-col overflow-hidden rounded-2xl text-left transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-lg focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50 focus-visible:outline-none motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                <span className="relative block aspect-[16/10] w-full overflow-hidden">
                  <Cover id={g.id} costume={costume} />
                  {g.tag && <span className="absolute top-3 left-3 rounded-md bg-black/60 px-2 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">{g.tag}</span>}
                </span>
                <span className="flex flex-1 flex-col gap-1.5 p-4">
                  <span className="text-base font-semibold">{g.title}</span>
                  <span className="text-sm text-[hsl(var(--muted-foreground))]">{g.tagline}</span>
                  <span className="text-xs text-[hsl(var(--muted-foreground))]/80">{g.controls}</span>
                  {(!g.lab || g.bestLabel) && <span className="mt-auto flex items-center gap-1.5 pt-3 text-xs" data-testid={`best-${g.id}`}>
                    <Trophy size={13} aria-hidden className="text-amber-500" />
                    {bests[g.id] > 0 ? <>{g.bestLabel ?? "Tu récord"}: <span className="font-semibold tabular-nums">{bests[g.id].toLocaleString("es-MX")}</span></> : <span className="text-[hsl(var(--muted-foreground))]">Sin récord todavía</span>}
                  </span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
