import test from "node:test";
import assert from "node:assert/strict";
import { markdownToPlain } from "../clipboard.js";

test("markdownToPlain keeps the content and drops the marks", () => {
  const md = "### Laptops\n- **Dell Latitude**, serie `4471-52NT`\n- Ver [ficha](/app/m/x)\n\n| Marca | Total |\n|---|---:|\n| Dell | 40 |\n| HP | 12 |";
  assert.equal(markdownToPlain(md), "Laptops\n- Dell Latitude, serie 4471-52NT\n- Ver ficha\n\nMarca\tTotal\nDell\t40\nHP\t12");
});
