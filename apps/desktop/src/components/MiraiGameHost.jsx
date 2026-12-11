// Mounted once in the app shell. Opening the games from anywhere (the /jugar command, five taps on MirAI, the palette) is a
// request in the miraiCostume store (`playing`: "catalog" or a game id); here it becomes a navigation to /app/juegos[/id], so
// the games have their own URL and survive a reload (games/GamesScreen.jsx renders them).
import { Suspense, lazy, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { setPlaying, useColoring, usePlaying } from "../lib/miraiCostume";

const MiraiColorDialog = lazy(() => import("../app/home/MiraiColorDialog"));

export function MiraiGameHost() {
  const playing = usePlaying();
  const coloring = useColoring();
  const navigate = useNavigate();
  useEffect(() => {
    if (!playing) return;
    setPlaying(false);
    navigate(playing === "catalog" ? "/app/juegos" : `/app/juegos/${playing}`);
  }, [playing, navigate]);
  if (!coloring) return null;
  return <Suspense fallback={null}><MiraiColorDialog /></Suspense>;
}
