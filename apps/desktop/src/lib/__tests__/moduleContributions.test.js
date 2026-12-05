import test from "node:test";
import assert from "node:assert/strict";
import { buildUniversal } from "../universal/universalItems.js";
import { moduleContributions } from "../universal/moduleContributions.js";

const homeSearch = {
  intents: [
    { id: "pendientes", title: "Recepciones pendientes", terms: ["recepcion", "equipos"], verbs: ["ver"], action: { type: "open", path: "/pendientes" } },
    { id: "serie", title: "Buscar numero de serie", terms: ["serie"], verbs: ["buscar"], action: { type: "scope" } },
  ],
  commands: [
    { name: "recepcion", aliases: ["recibir"], category: "Ir a", intentId: "pendientes" },
    { name: "mirai", category: "Ir a", intentId: "pendientes" },
    { name: "nota", category: "Ir a", intentId: "pendientes" },
  ],
};
const recepcion = { key: "custom.recepcion", name: "Recepcion", icon: "Truck", color: "#2563eb", navigation: [{ path: "/pendientes", label: "Pendientes" }], manifest: { homeSearch } };
const inventory = { key: "runly.inventory", name: "Inventario", icon: "Package", navigation: [{ path: "/inventory", label: "Inventario" }] };

test("a module's declared intent resolves without AI and shows its module", () => {
  const { top } = buildUniversal({ mode: null, text: "ver recepcion equipos", modules: [recepcion] });
  const hit = top[0].items[0];
  assert.equal(hit.action.type, "open");
  assert.equal(hit.action.path, "/pendientes");
  assert.equal(hit.action.moduleKey, "custom.recepcion");
  assert.match(hit.subtitle, /Recepcion/);
});

test("its command works, reserved and built-in names are not stolen", () => {
  const slash = (t, modules) => buildUniversal({ mode: "modules", text: t, modules }).top[0]?.items ?? [];
  assert.equal(slash("recepcion", [recepcion])[0].action.path, "/pendientes");
  assert.equal(slash("recibir", [recepcion]).length, 1);
  assert.equal(slash("mirai", [recepcion]).length, 0);
  assert.equal(slash("nota", [recepcion]).length, 0);
});

test("without the module (uninstalled or unauthorized) nothing is contributed", () => {
  assert.equal(buildUniversal({ mode: null, text: "ver recepcion", modules: [inventory] }).top.length, 0);
  assert.equal(buildUniversal({ mode: "modules", text: "recepcion", modules: [inventory] }).top.length, 0);
  assert.deepEqual(moduleContributions([inventory]), { intents: [], commands: [], pages: [] });
});

test("a path outside the module navigation is dropped", () => {
  const bad = { ...recepcion, navigation: [{ path: "/otra", label: "Otra" }] };
  assert.equal(moduleContributions([bad]).intents.some((i) => i.action.path), false);
});
