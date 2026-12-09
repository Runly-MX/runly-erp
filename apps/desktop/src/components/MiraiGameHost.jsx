// Mounted once in the app shell: the Runly Games catalog and the games open from any screen (the /jugar command, five taps
// on MirAI) and their code loads only then. `playing` is false, "catalog" or a game id.
import { Suspense, lazy, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { setPlaying, useColoring, usePlaying } from "../lib/miraiCostume";
import { serverAccessGames, visibleGames } from "../games/catalog.js";
import { useAuth } from "../auth/AuthProvider";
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
  const { session } = useAuth();
  const token = session?.access_token;
  // Runly Bump room invitation (/app/home?juego=bump&sala=CODE), opened by a click on the notification: Bump opens on
  // "Jugar con compañeros" with that invitation highlighted (an open Bump gets it through the invite store); joining
  // still needs a press on "Unirse". Labs flag or server preview access only.
  useEffect(() => {
    const q = new URLSearchParams(search);
    if (q.get("juego") !== "bump" || !q.get("sala")) return;
    const code = q.get("sala");
    q.delete("juego"); q.delete("sala");
    navigate({ pathname, search: q.toString() ? `?${q}` : "", hash }, { replace: true });
    const open = () => { setPendingInvite(code); setPlaying("bump"); };
    if (visibleGames().some((g) => g.id === "bump")) open();
    else serverAccessGames(token).then((g) => { if (g.bump) open(); });
  }, [search, pathname, hash, navigate, token]);
  if (!playing && !coloring) return null;
  return <Suspense fallback={null}>{playing ? <Game id={playing} /> : <MiraiColorDialog />}</Suspense>;
}
