import { test } from "node:test";
import assert from "node:assert/strict";
import { soloMenuAction } from "../record-actions.js";

test("soloMenuAction returns the action only when it is the only one", () => {
  const action = { key: "delete" };
  assert.equal(soloMenuAction([action]), action);
  assert.equal(soloMenuAction([]), null);
  assert.equal(soloMenuAction([action, action]), null);
});
