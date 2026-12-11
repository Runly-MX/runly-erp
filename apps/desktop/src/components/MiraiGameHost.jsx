// Mounted once in the app shell. Opening the games from anywhere (the /jugar command, five taps on MirAI, the palette) is a
// request in the miraiCostume store (`playing`: "catalog" or a game id); here it becomes a navigation to /app/juegos[/id], so
// the games have their own URL and survive a reload (games/GamesScreen.jsx renders them).
import { Suspense, lazy, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { setPlaying, useColoring, usePlaying } from "../lib/miraiCostume";
import { serverAccessGames, visibleGames } from "../games/catalog.js";
import { useAuth } from "../auth/AuthProvider";
import { setPendingInvite } from "../games/bump/online/invite.js";

const MiraiColorDialog = lazy(() => import("../app/home/MiraiColorDialog"));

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
  useEffect(() => {
    if (!playing) return;
    setPlaying(false);
    navigate(playing === "catalog" ? "/app/juegos" : `/app/juegos/${playing}`);
  }, [playing, navigate]);
  if (!coloring) return null;
  return <Suspense fallback={null}><MiraiColorDialog /></Suspense>;
}
