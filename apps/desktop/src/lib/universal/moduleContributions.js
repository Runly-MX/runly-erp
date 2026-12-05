// Intents and "/" commands that installed modules declare in manifest.homeSearch, merged
// with the built-in registry. The contract and its limits live in @runly/module-engine
// (validated at install, re-checked here): a contribution can only open its own module
// (or one of its own nav paths) or scope the search to it. Built-in commands always win
// a name collision; between modules, the lower module key wins. Pure: node --test.
import { sanitizeHomeSearch, RESERVED_COMMAND_NAMES } from "@runly/module-engine/browser";
import { SLASH_COMMANDS } from "./commands.js";

function navPathsOf(module) {
  const paths = new Set();
  const walk = (entries) => {
    for (const nav of entries ?? []) {
      if (nav?.path) paths.add(nav.path);
      walk(nav?.children);
    }
  };
  walk(module?.navigation);
  return paths;
}

const cache = new WeakMap();

// `modules` must already be the installed + authorized set (availableModules), so a
// disabled, uninstalled or unauthorized module contributes nothing.
export function moduleContributions(modules = []) {
  if (cache.has(modules)) return cache.get(modules);
  const taken = new Set([...RESERVED_COMMAND_NAMES, ...SLASH_COMMANDS.flatMap((c) => [c.name, ...c.aliases])]);
  const out = { intents: [], commands: [], pages: [] };
  for (const module of [...modules].sort((a, b) => String(a.key).localeCompare(String(b.key)))) {
    const block = module?.manifest?.homeSearch;
    if (!block) continue;
    const part = sanitizeHomeSearch(module.key, block, { navPaths: navPathsOf(module), taken });
    out.intents.push(...part.intents);
    out.commands.push(...part.commands);
    out.pages.push(...part.pages);
  }
  cache.set(modules, out);
  return out;
}
