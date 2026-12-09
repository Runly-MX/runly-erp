// Mounted once in the app shell: the Runly Games catalog and the games open from any screen (the /jugar command, five taps
// on MirAI) and their code loads only then. `playing` is false, "catalog" or a game id.
import { Suspense, lazy } from "react";
import { setPlaying, useColoring, usePlaying } from "../lib/miraiCostume";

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
  if (!playing && !coloring) return null;
  return <Suspense fallback={null}>{playing ? <Game id={playing} /> : <MiraiColorDialog />}</Suspense>;
}
