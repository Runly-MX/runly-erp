import test from "node:test";
import assert from "node:assert/strict";
import { KEEP_MS, filesFor, rememberFiles } from "../tabFiles.js";

test("attached files expire in the tab's memory after 45 minutes, even without a reload", () => {
  const file = { name: "ventas.csv", size: 10 };
  rememberFiles([{ id: "ref-1", file }]);
  assert.equal(filesFor(["ref-1"])?.[0].file, file);
  assert.equal(filesFor(["ref-1"], Date.now() + KEEP_MS + 1), null);
  assert.equal(filesFor(["ref-1"]), null, "forgotten for good once expired");
});
