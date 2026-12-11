// /app/juegos and /app/juegos/:game. The URL is the source of truth, so a reload stays in the same game; each game is
// still a lazy overlay (its engine and art load only when its route opens). A route is never an authorization: a Labs
// game opens only when this person may see it (the local Labs flag or the server's grant), otherwise the address falls
// back to the catalog, and an unknown game id does the same. The server still enforces access on its own endpoints.
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "../auth/AuthProvider";
import { useActiveCompany } from "../company/ActiveCompanyProvider";
import GamesCatalog from "./GamesCatalog.jsx";
import { gameById, serverAccessGames, visibleGames } from "./catalog.js";

const MiraiGame = lazy(() => import("../app/home/MiraiGame"));
const OrbitGame = lazy(() => import("./orbit/OrbitGame.jsx"));
const BumpGame = lazy(() => import("./bump/BumpGame.jsx"));

export default function GamesScreen() {
  const { game } = useParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  // Founder Preview: Labs games the server opens to this person (asked here, never at Runly start). null = not answered yet.
  const [granted, setGranted] = useState(null);
  useEffect(() => {
    let alive = true;
    setGranted(null);
    serverAccessGames(session?.access_token).then((g) => { if (alive) setGranted(g); });
    return () => { alive = false; };
  }, [session?.access_token, activeCompanyId]);
  const games = useMemo(() => visibleGames(granted ?? {}), [granted]);
  const known = gameById(game);
  const allowed = !known || games.some((g) => g.id === known.id);
  const denied = known && !allowed && granted !== null;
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
          {id === "bump" && <BumpGame open onExit={toCatalog} onClose={toCatalog} />}
        </Suspense>
      )}
    </>
  );
}
