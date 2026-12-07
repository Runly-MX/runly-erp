import crypto from "node:crypto";
import fs from "node:fs/promises";

const LINE = /^([\t ﻿]*(?:export[\t ]+)?AI_CREDENTIAL_KEYS[\t ]*=)[\t ]*(.*?)[\t ]*$/m;

// Creates the master key of the sealed AI credentials once. A stored value is never replaced or printed.
// Returns "kept" | "generated".
export async function ensureAiCredentialKeys(file) {
  let text = "";
  try { text = await fs.readFile(file, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const match = LINE.exec(text);
  const value = match ? match[2].replace(/^["']|["']$/g, "") : "";
  if (value && !value.startsWith("<")) return "kept";
  const line = `AI_CREDENTIAL_KEYS=k1:${crypto.randomBytes(32).toString("base64")}`;
  const next = match
    ? text.replace(LINE, () => line)
    : `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
  await fs.writeFile(file, next, { encoding: "utf8", mode: 0o600 });
  return "generated";
}
