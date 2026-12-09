// Mounted once in the app shell: the Runly Games catalog and the games open from any screen (the /jugar command, five taps
// on MirAI) and their code loads only then. `playing` is false, "catalog" or a game id.
import { Suspense, lazy, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { setPlaying, useColoring, usePlaying } from "../lib/miraiCostume";
import { visibleGames } from "../games/catalog.js";
import { setPendingInvite } from "../games/bump/online/invite.js";

const MiraiColorDialog = lazy(() => import("../app/home/MiraiColorDialog"));
const MiraiGame = lazy(() => import("../app/home/MiraiGame"));
const GamesCatalog = lazy(() => import("../games/GamesCatalog.jsx"));
const OrbitGame = lazy(() => import("../games/orbit/OrbitGame.jsx"));
const BumpGame = lazy(() => import("../games/bump/BumpGame.jsx"));

function Game({ id }) {
  if (id === "saltos") return <MiraiGame open />;
  if (id === "orbit") return <OrbitGame open onExit={() => setPlaying("catalog")} onClose={() => setPlaying(false)} />;
  if (id === "bump") return <BumpGame open onExit={() => setPlaying("catalog")} onClose={() => setPlaying(false)} />;
  return <GamesCatalog onPick={(g) => setPlaying(g)} onClose={() => setPlaying(false)} />;
}

export function MiraiGameHost() {
  const playing = usePlaying();
  const coloring = useColoring();
  const { search, pathname, hash } = useLocation();
  const navigate = useNavigate();
  // Runly Bump room invitation (/app/home?juego=bump&sala=CODE): opens the game, which joins the room. Labs only.
  useEffect(() => {
    const q = new URLSearchParams(search);
    if (q.get("juego") !== "bump" || !q.get("sala")) return;
    const code = q.get("sala");
    q.delete("juego"); q.delete("sala");
    navigate({ pathname, search: q.toString() ? `?${q}` : "", hash }, { replace: true });
    if (!visibleGames().some((g) => g.id === "bump")) return;
    setPendingInvite(code);
    setPlaying("bump");
  }, [search, pathname, hash, navigate]);
  if (!playing && !coloring) return null;
  return <Suspense fallback={null}>{playing ? <Game id={playing} /> : <MiraiColorDialog />}</Suspense>;
}
