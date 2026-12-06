// "v2" art pack (mirai-modular-v2): the body, the 8 expressions and the 18 wardrobe pieces as independent SVGs plus the
// Saltos game art. The body and the expressions (about 20 KB) are bundled with the avatar so it paints at once; the wardrobe
// and the game art are separate lazy chunks, fetched only when a piece is worn or the game opens.
import { entriesFromManifest } from "./manifestAdapter.js";
import manifest from "../../assets/mirai/v2/manifest.json";

const base = "../../assets/mirai/v2/";
const eager = import.meta.glob("../../assets/mirai/v2/character/**/*.svg", { query: "?raw", import: "default", eager: true });
const lazy = import.meta.glob(["../../assets/mirai/v2/wardrobe/**/*.svg", "../../assets/mirai/v2/game/*.svg"], { query: "?raw", import: "default" });

const loaders = (file) => {
  const key = base + file;
  if (key in eager) return { value: eager[key] };
  if (key in lazy) return { load: lazy[key] };
  return null;
};

export const v2Pack = { id: "v2", version: manifest.version, entries: entriesFromManifest(manifest, loaders) };
export { manifest as v2Manifest };
