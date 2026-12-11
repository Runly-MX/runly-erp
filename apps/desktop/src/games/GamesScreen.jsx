// /app/juegos and /app/juegos/:game. The URL is the source of truth, so a reload stays in the same game; each game is
// still a lazy overlay (its engine and art load only when its route opens).
import { Suspense, lazy } from "react";
import { useNavigate, useParams } from "react-router-dom";
import GamesCatalog from "./GamesCatalog.jsx";
import { gameById } from "./catalog.js";

const MiraiGame = lazy(() => import("../app/home/MiraiGame"));
const OrbitGame = lazy(() => import("./orbit/OrbitGame.jsx"));
const BumpGame = lazy(() => import("./bump/BumpGame.jsx"));

export default function GamesScreen() {
  const { game } = useParams();
  const navigate = useNavigate();
  const toCatalog = () => navigate("/app/juegos");
  const id = gameById(game) ? game : null;
  return (
    <>
      <GamesCatalog onPick={(g) => navigate(`/app/juegos/${g}`)} />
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
