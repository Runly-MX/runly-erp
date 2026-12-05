// manifest.homeSearch: how a module takes part in the Home input and Ctrl+K without any
// code (spec RUNLY_HOME_2_H6). Declarative and closed: an intent can only open the module
// (or one of its own navigation paths) or scope the search to it; a command points at one
// of the module's own intents. Nothing here is a route, SQL, HTTP or script.
//
//   homeSearch: {
//     intents:  [{ id, title, subtitle?, icon?, create?, verbs?, terms, action: { type: 'open'|'scope', path? } }],
//     commands: [{ name, aliases?, category: 'Crear'|'Ir a', intentId, hint? }],
//     pages:    [{ id, title, subtitle?, icon?, path, terms, permission? }],  // shortcuts to own sub-pages (settings, reports...)
//   }
//
// The same function validates at install time (errors) and re-checks at runtime in the
// browser (`sanitizeHomeSearch` drops whatever fails), so a stale or hand-edited manifest
// can never widen what the input is allowed to do.

export const HOME_SEARCH_LIMITS = Object.freeze({ pages: 12, intents: 8, commands: 6, terms: 8, verbs: 8, aliases: 4, text: 60, hint: 80, word: 24 })
export const HOME_SEARCH_ACTIONS = Object.freeze(['open', 'scope'])
export const HOME_SEARCH_CATEGORIES = Object.freeze(['Crear', 'Ir a'])
// Names a module may never claim: platform commands, MirAI and system areas.
export const RESERVED_COMMAND_NAMES = Object.freeze([
  'nota', 'notas', 'tarea', 'tareas', 'reunion', 'activo', 'chat', 'archivo', 'calendario',
  'mirai', 'mira', 'ia', 'ai', 'asistente', 'ayuda', 'help', 'ajustes', 'config', 'configuracion',
  'admin', 'sistema', 'seguridad', 'permisos', 'usuarios', 'empresa', 'salir', 'logout', 'login',
])

const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/
const NAME_RE = /^[a-z][a-z0-9]{1,15}$/
const WORD_RE = /^[a-z0-9à-ÿ][a-z0-9à-ÿ ]{0,23}$/i
const PATH_RE = /^\/[a-zA-Z0-9/_-]{0,80}$/
const ICON_RE = /^[A-Z][A-Za-z0-9]{1,40}$/
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const words = (list, max) => Array.isArray(list) && list.length <= max && list.every((w) => typeof w === 'string' && WORD_RE.test(w.trim()))

function intentProblems(intent) {
  const out = []
  if (!isObj(intent)) return ['must be an object']
  if (!ID_RE.test(String(intent.id ?? ''))) out.push('id must be lowercase letters, digits, - or _ (2-32 chars)')
  if (!text(intent.title, HOME_SEARCH_LIMITS.text)) out.push(`title is required (max ${HOME_SEARCH_LIMITS.text} chars)`)
  if (intent.subtitle !== undefined && !text(intent.subtitle, HOME_SEARCH_LIMITS.text)) out.push('subtitle must be text (max 60 chars)')
  if (intent.icon !== undefined && !ICON_RE.test(String(intent.icon))) out.push('icon must be a Lucide icon name')
  if (intent.create !== undefined && typeof intent.create !== 'boolean') out.push('create must be true or false')
  if (!Array.isArray(intent.terms) || intent.terms.length < 1 || !words(intent.terms, HOME_SEARCH_LIMITS.terms)) out.push(`terms must be 1-${HOME_SEARCH_LIMITS.terms} short words`)
  if (intent.verbs !== undefined && !words(intent.verbs, HOME_SEARCH_LIMITS.verbs)) out.push(`verbs must be at most ${HOME_SEARCH_LIMITS.verbs} short words`)
  const action = intent.action
  if (!isObj(action) || !HOME_SEARCH_ACTIONS.includes(action.type)) out.push(`action.type must be one of ${HOME_SEARCH_ACTIONS.join(', ')}`)
  else {
    if (action.path !== undefined && (action.type !== 'open' || !PATH_RE.test(String(action.path)) || String(action.path).includes('..'))) out.push('action.path is only for "open" and must be a path inside the module')
    if (Object.keys(action).some((k) => !['type', 'path'].includes(k))) out.push('action only accepts type and path')
  }
  return out
}

function pageProblems(page) {
  const out = []
  if (!isObj(page)) return ['must be an object']
  if (!ID_RE.test(String(page.id ?? ''))) out.push('id must be lowercase letters, digits, - or _ (2-32 chars)')
  if (!text(page.title, HOME_SEARCH_LIMITS.text)) out.push(`title is required (max ${HOME_SEARCH_LIMITS.text} chars)`)
  if (page.subtitle !== undefined && !text(page.subtitle, HOME_SEARCH_LIMITS.text)) out.push('subtitle must be text (max 60 chars)')
  if (page.icon !== undefined && !ICON_RE.test(String(page.icon))) out.push('icon must be a Lucide icon name')
  if (!PATH_RE.test(String(page.path ?? '')) || String(page.path).includes('..')) out.push('path must be a path inside the module')
  if (!Array.isArray(page.terms) || page.terms.length < 1 || !words(page.terms, HOME_SEARCH_LIMITS.terms)) out.push(`terms must be 1-${HOME_SEARCH_LIMITS.terms} short words`)
  if (page.permission !== undefined && !/^[a-z][a-z0-9_.-]{1,60}$/i.test(String(page.permission))) out.push('permission must be a permission key')
  return out
}

function commandProblems(command, intentIds) {
  const out = []
  if (!isObj(command)) return ['must be an object']
  const name = String(command.name ?? '')
  if (!NAME_RE.test(name)) out.push('name must be 2-16 lowercase letters or digits')
  else if (RESERVED_COMMAND_NAMES.includes(name)) out.push(`name "${name}" is reserved by the platform`)
  if (command.aliases !== undefined) {
    if (!Array.isArray(command.aliases) || command.aliases.length > HOME_SEARCH_LIMITS.aliases || command.aliases.some((a) => !NAME_RE.test(String(a)))) out.push(`aliases must be at most ${HOME_SEARCH_LIMITS.aliases} names like the command name`)
    else if (command.aliases.some((a) => RESERVED_COMMAND_NAMES.includes(a))) out.push('an alias is reserved by the platform')
  }
  if (!HOME_SEARCH_CATEGORIES.includes(command.category)) out.push(`category must be one of ${HOME_SEARCH_CATEGORIES.join(', ')}`)
  if (!intentIds.has(command.intentId)) out.push('intentId must be the id of an intent of this module')
  if (command.hint !== undefined && !text(command.hint, HOME_SEARCH_LIMITS.hint)) out.push('hint must be text (max 80 chars)')
  return out
}

export function validateHomeSearch(manifest, errors) {
  const block = manifest?.homeSearch
  if (block === undefined) return
  if (!isObj(block)) { errors.push('homeSearch must be an object { intents, commands }'); return }
  for (const key of Object.keys(block)) if (!['intents', 'commands', 'pages'].includes(key)) errors.push(`homeSearch.${key} is not supported`)
  const intents = block.intents ?? []
  const commands = block.commands ?? []
  if (!Array.isArray(intents) || intents.length > HOME_SEARCH_LIMITS.intents) { errors.push(`homeSearch.intents must be a list of at most ${HOME_SEARCH_LIMITS.intents}`); return }
  if (!Array.isArray(commands) || commands.length > HOME_SEARCH_LIMITS.commands) { errors.push(`homeSearch.commands must be a list of at most ${HOME_SEARCH_LIMITS.commands}`); return }
  const pages = block.pages ?? []
  if (!Array.isArray(pages) || pages.length > HOME_SEARCH_LIMITS.pages) { errors.push(`homeSearch.pages must be a list of at most ${HOME_SEARCH_LIMITS.pages}`); return }
  pages.forEach((page, i) => { for (const p of pageProblems(page)) errors.push(`homeSearch.pages[${i}].${p}`) })
  const ids = new Set()
  intents.forEach((intent, i) => {
    for (const p of intentProblems(intent)) errors.push(`homeSearch.intents[${i}].${p}`)
    if (isObj(intent) && ids.has(intent.id)) errors.push(`homeSearch.intents[${i}].id "${intent.id}" is duplicated`)
    if (isObj(intent)) ids.add(intent.id)
  })
  const names = new Set()
  commands.forEach((command, i) => {
    for (const p of commandProblems(command, ids)) errors.push(`homeSearch.commands[${i}].${p}`)
    for (const n of [command?.name, ...(Array.isArray(command?.aliases) ? command.aliases : [])]) {
      if (typeof n !== 'string') continue
      if (names.has(n)) errors.push(`homeSearch.commands[${i}]: "${n}" is used twice in this module`)
      names.add(n)
    }
  })
}

// Runtime filter for the browser. `navPaths` is the set of paths of the module's own
// navigation; an "open" path outside it is dropped. `taken` holds command names already
// owned (reserved + earlier modules): a colliding name or alias is removed, never replaced.
export function sanitizeHomeSearch(moduleKey, block, { navPaths = new Set(), taken = new Set() } = {}) {
  const out = { intents: [], commands: [], pages: [] }
  if (!isObj(block) || !Array.isArray(block.intents ?? [])) return out
  for (const page of (Array.isArray(block.pages) ? block.pages : []).slice(0, HOME_SEARCH_LIMITS.pages)) {
    if (pageProblems(page).length) continue
    out.pages.push({ id: `${moduleKey}:${page.id}`, moduleKey, title: page.title, subtitle: page.subtitle, icon: page.icon, path: page.path, terms: page.terms.map((w) => w.trim()), permission: page.permission })
  }
  const ok = new Set()
  for (const intent of (block.intents ?? []).slice(0, HOME_SEARCH_LIMITS.intents)) {
    if (intentProblems(intent).length || ok.has(intent.id)) continue
    if (intent.action.path && !navPaths.has(intent.action.path)) continue
    ok.add(intent.id)
    out.intents.push({
      id: `${moduleKey}:${intent.id}`,
      moduleKey,
      title: intent.title,
      subtitle: intent.subtitle,
      icon: intent.icon,
      create: Boolean(intent.create),
      verbs: (intent.verbs ?? []).map((w) => w.trim()),
      terms: intent.terms.map((w) => w.trim()),
      action: intent.action.type === 'open' && intent.action.path ? { type: 'open', path: intent.action.path } : { type: intent.action.type },
    })
  }
  for (const command of (Array.isArray(block.commands) ? block.commands : []).slice(0, HOME_SEARCH_LIMITS.commands)) {
    if (commandProblems(command, ok).length) continue
    const names = [command.name, ...(command.aliases ?? [])].filter((n) => !taken.has(n) && !RESERVED_COMMAND_NAMES.includes(n))
    if (names[0] !== command.name) continue
    for (const n of names) taken.add(n)
    out.commands.push({ name: command.name, aliases: names.slice(1), category: command.category, intentId: `${moduleKey}:${command.intentId}`, takesText: false, hint: command.hint ?? `/${command.name}` })
  }
  return out
}
