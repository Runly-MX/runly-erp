import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../diagnose-games-ws.mjs";

test("only a game-server ticket rejection counts as a working WebSocket path", () => {
  assert.equal(classify({ closeCode: 4401 }).ok, true);
  for (const r of [{ status: 200 }, { status: 400 }, { status: 403 }, { status: 404 }, { status: 502 }, { closeCode: 1006 }, { closeCode: 4408 }, {}])
    assert.equal(classify(r).ok, false, JSON.stringify(r));
  assert.match(classify({ status: 200 }).message, /Upgrade/);
  assert.match(classify({ status: 403 }).message, /GAMES_WS_ALLOWED_ORIGINS/);
});
