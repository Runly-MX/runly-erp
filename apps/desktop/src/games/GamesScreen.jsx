// /app/juegos and /app/juegos/:game. The URL is the source of truth, so a reload stays in the same game; each game is
// still a lazy overlay (its engine and art load only when its route opens). A route is never an authorization: a Labs
// game opens only when this person may see it (the local Labs flag), otherwise the address falls back to the catalog,
// and an unknown game id does the same.
import { Suspense, lazy, useEffect, useMemo } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import GamesCatalog from "./GamesCatalog.jsx";
import { gameById, visibleGames } from "./catalog.js";

const MiraiGame = lazy(() => import("../app/home/MiraiGame"));
const OrbitGame = lazy(() => import("./orbit/OrbitGame.jsx"));

export default function GamesScreen() {
  const { game } = useParams();
  const navigate = useNavigate();
  const games = useMemo(() => visibleGames(), []);
  const known = gameById(game);
  const allowed = !known || games.some((g) => g.id === known.id);
  const denied = known && !allowed;
  useEffect(() => { if (denied) toast.error(`${known.title} no está disponible para ti.`); }, [denied, known]);

  if (game && !known) return <Navigate to="/app/juegos" replace />;
  if (denied) return <Navigate to="/app/juegos" replace />;
  const toCatalog = () => navigate("/app/juegos");
  const id = known && allowed ? known.id : null;
  return (
    <>
      <GamesCatalog games={games} onPick={(g) => navigate(`/app/juegos/${g}`)} />
      {id && (
        <Suspense fallback={null}>
          {id === "saltos" && <MiraiGame open onClose={toCatalog} />}
          {id === "orbit" && <OrbitGame open onExit={toCatalog} onClose={toCatalog} />}
        </Suspense>
      )}
    </>
  );
}
