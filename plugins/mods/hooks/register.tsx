import type { EngineInterface, Register } from 'claude-code'
import { claudeDirOf, findPaths, homeOf, isWin, mkdirs } from './platform'
import { readStatuses, type Status, type Tone } from './status'

// The Mods pane: one row per knowledge-work mod, with an On/Off switch that works
// in every chat (switches.json). Mods that draw something also get Shown/Hidden,
// kept as "<name>:hidden": true in the same file. Showing a side pane, or the
// Refresh panel, also leaves an open request for this chat.
// The list is found on disk, not typed in: every folder under <config>/mods with a
// plugin.json and a hooks.json that has "modules", every CLAUDE_CODE_PLUGIN_DIRS
// folder, every plugin in <config>/plugins/installed_plugins.json, and this chat's own
// <config>/dev-mods/<session id>/ mods. <config> is CLAUDE_CONFIG_DIR, else ~/.claude.

const PANE = 'mods'
const TITLE = 'Mods'
const NOTE = { plugin: 'mods', key: 'note' } as const
const HELP = { plugin: 'mods', key: 'help' } as const
const POLL_MS = 3000
const SCAN_MS = 10_000
const BUTTONS_COLS = 26

const GOOD = '#16a34a'
// Colour of a status line by tone. idle is dim.
const TONE_COLOR: Readonly<Record<Tone, string | undefined>> = { idle: undefined, live: '#2563eb', ok: GOOD, warn: '#d97706', bad: '#dc2626' }

// hide: has a Shown/Hidden switch. ask: Show also leaves an open request. tip: the slash command.
type Mod = { name: string; title: string; what: string; pane: boolean; hide: boolean; ask: boolean; tip: string }
// A row in the pane: a known mod or one found on disk. switchable: its source reads switches.json.
// leftover: the title of the mod that replaced a retired name still running on disk, else ''.
// modes: set when the mod has modes and the running copy reads its "<name>:mode" key.
type Row = Mod & { switchable: boolean; chatOnly: boolean; leftover: string; modes: Modes | null }
type Modes = { values: readonly string[]; fallback: string }

// The mods with modes. Their row shows one button per choice instead of On/Off.
const MODES_OF: Readonly<Record<string, Modes>> = {
  'context-distiller': { values: ['off', 'suggest', 'auto', 'safe'], fallback: 'suggest' },
  'search-distiller': { values: ['off', 'suggest', 'auto'], fallback: 'suggest' },
  'model-picker': { values: ['off', 'suggest', 'auto'], fallback: 'auto' },
  'effort-optimizer': { values: ['off', 'suggest', 'auto'], fallback: 'suggest' },
  'efficient-browser-use': { values: ['shrink', 'describe'], fallback: 'shrink' },
}
// Off is a choice for every one of them, listed first.
const choicesOf = (modes: Modes) => ['off', ...modes.values.filter(v => v !== 'off')]

const MODS: readonly Mod[] = [
  { name: 'cache-manager', title: 'Cache Manager', what: 'Counts down until the cache goes cold', pane: false, hide: true, ask: false, tip: '/cache-manager to show or hide' },
  { name: 'handoff', title: 'Handoff (Refresh)', what: 'Moves a long chat to a fresh one', pane: false, hide: true, ask: true, tip: '/refresh to show it' },
  { name: 'screen-share', title: 'Screen-Share Mode', what: 'Hides emails, phones and amounts on screen', pane: false, hide: false, ask: false, tip: '/screen-share to hide private data' },
  { name: 'brain-dump', title: 'Brain-Dump Shaper', what: 'Turns long rambling prompts into clear briefs', pane: false, hide: false, ask: false, tip: '' },
  { name: 'rule-saver', title: 'Rule Saver', what: 'Saves your corrections as lasting rules', pane: false, hide: false, ask: false, tip: '' },
  { name: 'subagents', title: 'Subagents', what: 'A card per subagent', pane: true, hide: true, ask: true, tip: '/subagents to open' },
  { name: 'overview', title: 'Overview', what: 'Progress bar above the prompt, to-dos, connectors, files and skills', pane: true, hide: true, ask: true, tip: '/overview to open' },
]

// Names a mod no longer goes by, and what replaced it. A copy still found on disk is
// listed as a leftover (no switches), not hidden: it keeps running until it is removed.
const RETIRED: Readonly<Record<string, string>> = {
  'helper-desk': 'Subagents', hq: 'Subagents', 'task-progress': 'Subagents', 'chat-inventory': 'Overview', 'cache-clock': 'Cache Manager', 'research-router': 'Search Distiller',
  'blast-radius': 'Command Guard', 'model-router': 'Model Picker', reflect: 'Rule Saver', 'context-bar-plus': 'Usage Bar',
}

// The pane groups mods under these headings. A mod not named here goes under Other.
const SECTIONS = ['Work', 'Safety', 'Meters', 'Look', 'Other'] as const
type Section = (typeof SECTIONS)[number]
const SECTION_OF: Readonly<Record<string, Section>> = {
  subagents: 'Work', overview: 'Work', handoff: 'Work', 'brain-dump': 'Work', 'rule-saver': 'Work',
  'context-distiller': 'Work', 'model-picker': 'Work', 'search-distiller': 'Work', 'replay-theater': 'Work',
  'efficient-browser-use': 'Work', 'effort-optimizer': 'Work', filetree: 'Work',
  'secret-vault': 'Safety', 'command-guard': 'Safety', checkpoint: 'Safety', 'screen-share': 'Safety',
  'cache-manager': 'Meters', 'usage-bar': 'Meters', 'savings-proof': 'Meters',
  skins: 'Look',
}
const sectionOf = (name: string): Section => SECTION_OF[name] ?? 'Other'
// A tile colour per heading, for the desktop icon.
const TILE: Readonly<Record<Section, string>> = { Work: '#2563eb', Safety: '#dc2626', Meters: '#d97706', Look: '#9333ea', Other: '#6b7280' }
const TILE_COLS = 4
// Below this width the buttons go under the text instead of beside it.
const NARROW = 48

// Module variables reset on a reload; the switches themselves live in the file.
let sid = ''
let lastRaw = ''
let cache: { at: number; rows: Row[] } | null = null

const NOT_SWITCHABLE = 'Not switchable yet. Ask Claude: add the /mods switch to this mod.'

const switchesPath = ($: EngineInterface) => `${claudeDirOf($)}/mods/switches.json`
const logPath = ($: EngineInterface) => `${claudeDirOf($)}/mods-logs/mods.log`

// What went wrong, in the pane itself: the reason first, then where the log is.
function failNote($: EngineInterface, what: string, err: unknown) {
  const msg = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim()
  return `${what}: ${msg.slice(0, 160) || 'unknown error'}. Log: ${logPath($)}`
}

function cut(s: string, n: number) {
  if (n <= 0) return ''
  return s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1))}…`
}

async function log($: EngineInterface, where: string, err: unknown) {
  try {
    const dir = `${claudeDirOf($)}/mods-logs`
    const file = `${dir}/mods.log`
    await mkdirs($, dir)
    let old = ''
    try {
      old = String(await $.fs.read(file))
    } catch {
      old = ''
    }
    const when = new Date(await $.clock.now()).toISOString()
    const msg = err instanceof Error ? err.message : String(err)
    await $.fs.write(file, `${old}${when} ${where}: ${msg}\n`.slice(-50_000))
  } catch {
    // Nowhere left to report it.
  }
}

async function readRaw($: EngineInterface) {
  try {
    const path = switchesPath($)
    if (!(await $.fs.exists(path))) return ''
    return String(await $.fs.read(path))
  } catch {
    return ''
  }
}

function parse(raw: string): Record<string, unknown> {
  try {
    const json = JSON.parse(raw) as unknown
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

async function readSwitches($: EngineInterface) {
  return parse(await readRaw($))
}

const isOff = (json: Record<string, unknown>, name: string) => json[name] === false
const isHidden = (json: Record<string, unknown>, name: string) => json[`${name}:hidden`] === true

// The lit choice: off when the mod is switched off, else its saved mode, else the default.
function litOf(json: Record<string, unknown>, name: string, modes: Modes): string {
  if (isOff(json, name)) return 'off'
  const mode = json[`${name}:mode`]
  return typeof mode === 'string' && modes.values.includes(mode) ? mode : modes.fallback
}

const offIn = (json: Record<string, unknown>, m: Row) => m.switchable && (m.modes ? litOf(json, m.name, m.modes) === 'off' : isOff(json, m.name))

async function save($: EngineInterface, json: Record<string, unknown>) {
  await mkdirs($, `${claudeDirOf($)}/mods`)
  const text = `${JSON.stringify(json, null, 2)}\n`
  await $.fs.write(switchesPath($), text)
  lastRaw = text
}

// Read the file again right before writing and change only our own keys. A file that is there
// but is not a JSON object is left as it is: writing would lose what is in it.
async function change($: EngineInterface, edit: (json: Record<string, unknown>) => void) {
  const path = switchesPath($)
  let json: Record<string, unknown> = {}
  if (await $.fs.exists(path)) {
    let found: unknown = null
    const text = String(await $.fs.read(path))
    try {
      found = JSON.parse(text)
    } catch {
      found = null
    }
    if (!found || typeof found !== 'object' || Array.isArray(found)) throw new Error('switches.json is not valid JSON. Fix or delete it, then try again.')
    json = found as Record<string, unknown>
  }
  edit(json)
  await save($, json)
}

// Off is `false`; on deletes the key.
async function flip($: EngineInterface, name: string) {
  let turnOff = false
  await change($, json => {
    turnOff = !isOff(json, name)
    if (turnOff) json[name] = false
    else delete json[name]
  })
  return turnOff
}

// Hidden is `"<name>:hidden": true`; shown deletes the key.
async function flipHidden($: EngineInterface, name: string) {
  const key = `${name}:hidden`
  let hide = false
  await change($, json => {
    hide = !isHidden(json, name)
    if (hide) json[key] = true
    else delete json[key]
  })
  return hide
}

// Off keeps the mode; any other choice switches the mod on in that mode, in one write.
async function choose($: EngineInterface, name: string, choice: string) {
  await change($, json => {
    if (choice === 'off') {
      json[name] = false
    } else {
      delete json[name]
      json[`${name}:mode`] = choice
    }
  })
}

async function askOpen($: EngineInterface, name: string) {
  if (!sid) throw new Error('no session id')
  await $.fs.write(`${claudeDirOf($)}/mods/.open-${name}-${sid}`, '')
}

async function readText($: EngineInterface, path: string) {
  try {
    if (!(await $.fs.exists(path))) return ''
    return String(await $.fs.read(path))
  } catch {
    return ''
  }
}

// Folders (or links to folders) directly inside dir. A missing dir is an empty list.
async function listDirs($: EngineInterface, dir: string) {
  try {
    const entries = await $.fs.list(dir)
    return entries.filter(x => !x.name.startsWith('.') && (x.kind === 'dir' || x.isLink)).map(x => `${dir}/${x.name}`)
  } catch {
    return []
  }
}

// Plugins installed from a marketplace: ~/.claude/plugins/cache/<marketplace>/<plugin>/<version>, newest version name last.
async function cacheDirs($: EngineInterface) {
  const out: string[] = []
  for (const market of await listDirs($, `${claudeDirOf($)}/plugins/cache`)) {
    for (const plugin of await listDirs($, market)) {
      const versions = (await listDirs($, plugin)).sort()
      const last = versions[versions.length - 1]
      if (last) out.push(last)
    }
  }
  return out
}

// CLAUDE_CODE_PLUGIN_DIRS: folders split by ':' (';' on Windows), '~' meaning the home folder.
async function envDirs($: EngineInterface) {
  let raw: string | undefined
  try {
    raw = await $.env.get('CLAUDE_CODE_PLUGIN_DIRS')
  } catch {
    return []
  }
  if (!raw) return []
  const home = homeOf($)
  return raw
    .split((await isWin($)) ? ';' : ':')
    .map(x => x.trim())
    .filter(Boolean)
    .map(x => (x === '~' ? home : x.startsWith('~/') || x.startsWith('~\\') ? `${home}${x.slice(1)}` : x))
    .map(x => x.replace(/\\/g, '/').replace(/\/+$/, ''))
}

// Mods installed with /plugin, from a marketplace or a local folder: the config folder's
// plugins/installed_plugins.json. A plugin from a local-folder marketplace (say
// ~/Downloads/benai-mods) loads straight from that folder, so its source folder is found
// through known_marketplaces.json and the marketplace's own marketplace.json. Any other plugin
// loads from its installPath. A plugin turned off in settings.json enabledPlugins is left out.
// Returns null when there is no readable install list.
async function installedDirs($: EngineInterface): Promise<string[] | null> {
  const base = `${claudeDirOf($)}/plugins`
  const plugins = parse(await readText($, `${base}/installed_plugins.json`)).plugins
  if (!plugins || typeof plugins !== 'object') return null
  const markets = parse(await readText($, `${base}/known_marketplaces.json`))
  const enabled = parse(await readText($, `${claudeDirOf($)}/settings.json`)).enabledPlugins
  const off = (key: string) => !!enabled && typeof enabled === 'object' && (enabled as Record<string, unknown>)[key] === false
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const out: string[] = []
  for (const [key, entries] of Object.entries(plugins as Record<string, unknown>)) {
    if (off(key)) continue
    const at = key.lastIndexOf('@')
    const name = at > 0 ? key.slice(0, at) : key
    const market = at > 0 ? key.slice(at + 1) : ''
    for (const x of Array.isArray(entries) ? entries : []) {
      const p = x && typeof x === 'object' ? (x as Record<string, unknown>).installPath : undefined
      if (typeof p === 'string' && p) out.push(norm(p))
    }
    const m = market ? markets[market] : undefined
    const src = m && typeof m === 'object' ? (m as Record<string, unknown>).source : undefined
    const s = src && typeof src === 'object' ? (src as Record<string, unknown>) : {}
    if (s.source !== 'directory' || typeof s.path !== 'string') continue
    const root = norm(s.path)
    const manifest = parse(await readText($, `${root}/.claude-plugin/marketplace.json`))
    const meta = manifest.metadata && typeof manifest.metadata === 'object' ? (manifest.metadata as Record<string, unknown>) : {}
    const pluginRoot = typeof meta.pluginRoot === 'string' ? meta.pluginRoot.replace(/^\.\//, '').replace(/\/+$/, '') : ''
    for (const p of Array.isArray(manifest.plugins) ? manifest.plugins : []) {
      if (!p || typeof p !== 'object') continue
      const entry = p as Record<string, unknown>
      if (entry.name !== name || typeof entry.source !== 'string') continue
      const rel = entry.source.replace(/^\.\//, '').replace(/\/+$/, '')
      if (entry.source.startsWith('./') || !pluginRoot) out.push(norm(`${root}/${rel}`))
      else out.push(norm(`${root}/${pluginRoot}/${rel}`))
    }
  }
  return [...new Set(out)]
}

function titleCase(name: string) {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

// Every hooks source file, tests and backups left out.
async function hooksSource($: EngineInterface, dir: string) {
  let text = ''
  try {
    const entries = await $.fs.list(`${dir}/hooks`)
    for (const x of entries) {
      if (x.kind !== 'file' || !/\.(tsx?|jsx?|mjs|cjs)$/.test(x.name) || /\.test\./.test(x.name)) continue
      if (x.size > 2_000_000) continue
      text += `${await readText($, `${dir}/hooks/${x.name}`)}\n`
    }
  } catch {
    // An unreadable hooks folder means nothing is found in it.
  }
  return text
}

function commandsIn(source: string) {
  const out: string[] = []
  for (const m of source.matchAll(/command\.register\(\s*\{\s*name:\s*['"`]([^'"`]+)['"`]/g)) {
    const name = m[1] ?? ''
    if (name && !out.includes(name)) out.push(name)
  }
  return out
}

// A mod is a plugin.json plus a hooks.json with "modules". Anything else is not one.
async function inspect($: EngineInterface, dir: string, chatOnly: boolean): Promise<Row | null> {
  const pluginRaw = await readText($, `${dir}/.claude-plugin/plugin.json`)
  if (!pluginRaw) return null
  const hooksJson = parse(await readText($, `${dir}/hooks/hooks.json`))
  if (!('modules' in hooksJson)) return null
  const plugin = parse(pluginRaw)
  const folder = dir.split('/').pop() ?? ''
  const name = typeof plugin.name === 'string' && plugin.name ? plugin.name : folder
  if (!name || name === 'mods') return null
  const retired = RETIRED[name]
  if (retired) {
    return { name, title: titleCase(name), what: `Old name of ${retired}. Still running: remove this copy.`, tip: '', pane: false, hide: false, ask: false, switchable: false, chatOnly, leftover: retired, modes: null }
  }
  const source = await hooksSource($, dir)
  const known = MODS.find(m => m.name === name)
  const commands = commandsIn(source).map(c => `/${c}`)
  return {
    name,
    title: known?.title ?? titleCase(name),
    what: known?.what ?? (typeof plugin.description === 'string' ? plugin.description : ''),
    tip: known?.tip ?? commands.join(', '),
    pane: known?.pane ?? false,
    hide: known?.hide ?? false,
    ask: known?.ask ?? false,
    switchable: source.includes('switches.json'),
    chatOnly,
    leftover: '',
    modes: source.includes(':mode') ? (MODES_OF[name] ?? null) : null,
  }
}

// Known mods first in their old order, then new ones A to Z, then this chat's own.
async function scan($: EngineInterface): Promise<Row[]> {
  const base = claudeDirOf($)
  const found = new Map<string, Row>()
  const dirs: [string, boolean][] = []
  for (const d of await listDirs($, `${base}/mods`)) dirs.push([d, false])
  for (const d of await envDirs($)) dirs.push([d, false])
  // The cache keeps folders of plugins that were uninstalled or renamed; those are not running.
  // So the cache is only a stand-in when there is no install list to go by.
  const installed = await installedDirs($)
  for (const d of installed ?? (await cacheDirs($))) dirs.push([d, false])
  if (sid) for (const d of await listDirs($, `${base}/dev-mods/${sid}`)) dirs.push([d, true])
  const seen = new Set<string>()
  for (const [dir, chatOnly] of dirs) {
    if (seen.has(dir)) continue
    seen.add(dir)
    const row = await inspect($, dir, chatOnly)
    if (row && !found.has(row.name)) found.set(row.name, row)
  }
  const rows: Row[] = MODS.map(m => {
    const hit = found.get(m.name)
    found.delete(m.name)
    return { ...m, switchable: hit ? hit.switchable : true, chatOnly: hit ? hit.chatOnly : false, leftover: '', modes: hit?.modes ?? null }
  })
  const rest = [...found.values()].sort((a, b) => a.title.localeCompare(b.title))
  const mods = rest.filter(r => !r.leftover)
  return [...rows, ...mods.filter(r => !r.chatOnly), ...mods.filter(r => r.chatOnly), ...rest.filter(r => r.leftover)]
}

// The scan is kept for 10 seconds, so drawing stays fast.
async function getRows($: EngineInterface, force = false) {
  const now = await $.clock.now()
  if (!force && cache && now - cache.at < SCAN_MS) return cache.rows
  const rows = await scan($)
  cache = { at: now, rows }
  return rows
}

const sigOf = (rows: readonly Row[]) => rows.map(r => `${r.name}|${r.title}|${r.what}|${r.tip}|${r.switchable}|${r.chatOnly}|${r.leftover}|${!!r.modes}`).join('\n')

// While the pane is open, look again every 10 seconds and redraw when the list changed.
async function scanPoll($: EngineInterface) {
  let open = false
  try {
    open = (await $.ui.panes()).some(p => p.id === PANE)
  } catch {
    open = false
  }
  if (!open) return
  const before = sigOf(cache?.rows ?? [])
  const rows = await getRows($, true)
  if (sigOf(rows) !== before) $.ui.invalidate('ui.render')
}

// Another chat may flip a switch: redraw when the file changes.
async function poll($: EngineInterface) {
  const raw = await readRaw($)
  if (raw === lastRaw) return
  lastRaw = raw
  $.ui.invalidate('ui.render')
}

// Slash commands that plugins add, grouped by the mod that serves them.
type HelpGroup = { mod: string; commands: { name: string; description: string }[] }
async function helpGroups($: EngineInterface): Promise<HelpGroup[]> {
  const by = new Map<string, HelpGroup>()
  try {
    for (const c of await $.command.list()) {
      if (c.source !== 'plugin' || !c.plugin) continue
      const g = by.get(c.plugin) ?? { mod: c.plugin, commands: [] }
      g.commands.push({ name: c.name, description: c.description })
      by.set(c.plugin, g)
    }
  } catch (err) {
    await log($, 'command list', err)
  }
  const out = [...by.values()].sort((a, b) => a.mod.localeCompare(b.mod))
  for (const g of out) g.commands.sort((a, b) => a.name.localeCompare(b.name))
  return out
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await findPaths($)
      sid = await $.session.id()
      cache = null
      await $.command.register({ name: 'mods', description: 'Open the Mods pane: turn each mod on or off, or show or hide it, in every chat', immediate: true })
      lastRaw = await readRaw($)
      $.clock.every(POLL_MS, () => {
        void poll($).catch(err => log($, 'poll', err))
      })
      $.clock.every(SCAN_MS, () => {
        void scanPoll($).catch(err => log($, 'scan', err))
      })
    } catch (err) {
      await log($, 'session start', err)
    }
    return next(e)
  })

  on('command.run', { command: 'mods' }, async ($, e) => {
    const help = /^\s*help\s*$/i.test(String((e as { args?: string }).args ?? ''))
    try {
      await getRows($)
    } catch (err) {
      await log($, 'scan on open', err)
    }
    await $.state.set(HELP, help ? '1' : '')
    await $.ui.open({ id: PANE, title: TITLE })
    if (!help) return { text: 'Opened the Mods pane.' }
    const groups = await helpGroups($)
    const lines = groups.flatMap(g => [g.mod, ...g.commands.map(c => `  /${c.name}  ${c.description}`)])
    return { text: lines.length ? lines.join('\n') : 'No mod has a command.' }
  })

  on('ui.press', { plugin: 'mods', element: 'help' }, async ($, e) => {
    const open = ((await $.state.get(HELP)).value ?? '') === '1'
    await $.state.set(HELP, open ? '' : '1')
    return { element: e.element }
  })

  // Presses come here, not to onPress: a closure lives for one drawing only.
  on('ui.press', { plugin: 'mods', element: /^toggle-.+$/ }, async ($, e) => {
    const name = e.element.slice('toggle-'.length)
    const mod = (await getRows($)).find(m => m.name === name && m.switchable)
    if (!mod) return { element: e.element }
    try {
      const nowOff = await flip($, name)
      await $.state.set(NOTE, `${mod.title} is ${nowOff ? 'off' : 'on'} in every chat.`)
    } catch (err) {
      await log($, `toggle ${name}`, err)
      await $.state.set(NOTE, failNote($, `Could not change ${mod.title}`, err))
    }
    return { element: e.element }
  })

  on('ui.press', { plugin: 'mods', element: /^show-.+$/ }, async ($, e) => {
    const name = e.element.slice('show-'.length)
    const mod = (await getRows($)).find(m => m.name === name && m.hide && m.switchable)
    if (!mod) return { element: e.element }
    try {
      if (isOff(await readSwitches($), name)) {
        await $.state.set(NOTE, `${mod.title} is off. Turn it on first.`)
        return { element: e.element }
      }
      const nowHidden = await flipHidden($, name)
      if (!nowHidden && mod.ask) await askOpen($, name)
      await $.state.set(NOTE, `${mod.title} is ${nowHidden ? 'hidden' : 'shown'} in every chat.`)
    } catch (err) {
      await log($, `show ${name}`, err)
      await $.state.set(NOTE, failNote($, `Could not change ${mod.title}`, err))
    }
    return { element: e.element }
  })

  // A mode button is `mode-<mod>-<choice>`.
  on('ui.press', { plugin: 'mods', element: /^mode-.+$/ }, async ($, e) => {
    const at = e.element.lastIndexOf('-')
    const name = e.element.slice('mode-'.length, at)
    const choice = e.element.slice(at + 1)
    const mod = (await getRows($)).find(m => m.name === name && m.switchable)
    if (!mod?.modes || !choicesOf(mod.modes).includes(choice)) return { element: e.element }
    try {
      await choose($, name, choice)
      await $.state.set(NOTE, choice === 'off' ? `${mod.title} is off in every chat.` : `${mod.title}: ${titleCase(choice)} in every chat.`)
      // Pressing the same choice twice leaves the note as it was, so ask for the redraw.
      $.ui.invalidate('ui.render')
    } catch (err) {
      await log($, `mode ${name}`, err)
      await $.state.set(NOTE, failNote($, `Could not change ${mod.title}`, err))
    }
    return { element: e.element }
  })

  // Open: for a side pane that is On and Shown, asks this chat to open it again.
  on('ui.press', { plugin: 'mods', element: /^open-.+$/ }, async ($, e) => {
    const name = e.element.slice('open-'.length)
    const mod = (await getRows($)).find(m => m.name === name && m.pane && m.switchable)
    if (!mod) return { element: e.element }
    try {
      const json = await readSwitches($)
      if (isOff(json, name) || isHidden(json, name)) {
        await $.state.set(NOTE, `${mod.title} is ${isOff(json, name) ? 'off' : 'hidden'}. Turn it on and show it first.`)
        return { element: e.element }
      }
      await askOpen($, name)
      await $.state.set(NOTE, `${mod.title} opens in this chat within 3 seconds.`)
    } catch (err) {
      await log($, `open ${name}`, err)
      await $.state.set(NOTE, failNote($, `Could not open ${mod.title}`, err))
    }
    return { element: e.element }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const noop = () => undefined
    const note = (await $.state.get(NOTE)).value ?? ''
    const json = await readSwitches($)
    const cols = Math.max(24, e.props.bodyColumns)

    let list: Row[] = []
    try {
      list = await getRows($)
    } catch (err) {
      await log($, 'scan', err)
      list = MODS.map(m => ({ ...m, switchable: true, chatOnly: false, leftover: '', modes: null }))
    }

    const desktop = e.surface !== 'terminal' && 'Svg' in els
    const narrow = cols < NARROW
    const live = list.filter(m => !m.leftover)
    const offCount = live.filter(m => offIn(json, m)).length
    const hiddenCount = live.filter(m => m.hide && m.switchable && !offIn(json, m) && isHidden(json, m.name)).length
    const summary = `${live.length - offCount} on · ${offCount} off · ${hiddenCount} hidden`
    const leftovers = list.filter(m => m.leftover)
    let status: Record<string, Status> = {}
    try {
      status = await readStatuses($, live.map(m => m.name), await $.clock.now())
    } catch (err) {
      await log($, 'status', err)
    }
    const talking = live.filter(m => status[m.name] && status[m.name]!.tone !== 'idle').slice(0, 4)

    const renderRow = (m: Row, section: Section) => {
      const off = offIn(json, m)
      const hidden = isHidden(json, m.name)
      const tile = desktop ? TILE_COLS + 1 : 2
      const buttons = m.switchable && !m.modes && !narrow ? BUTTONS_COLS : 0
      const width = Math.max(10, cols - tile - buttons - (buttons ? 1 : 0))
      const dim = off || !!m.leftover
      const marker = desktop ? (
        <Box width={TILE_COLS} height={1} justifyContent="center" backgroundColor={dim ? '#4b5563' : TILE[section]}>
          <Text bold color="#ffffff">
            {(m.title.match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase()}
          </Text>
        </Box>
      ) : (
        <Text color={m.leftover ? 'yellow' : off ? undefined : GOOD} dimColor={off}>
          {m.leftover ? '!' : off ? '○' : '●'}
        </Text>
      )
      const about = (
        <Box flexDirection="column" width={width}>
          <Text bold dimColor={dim} wrap="truncate-end">
            {cut(m.title, width)}
          </Text>
          {m.what ? (
            <Text dimColor wrap="wrap">
              {m.what}
            </Text>
          ) : null}
          {status[m.name] ? (
            <Text color={TONE_COLOR[status[m.name]!.tone]} dimColor={status[m.name]!.tone === 'idle'} wrap="wrap">
              {status[m.name]!.detail}
            </Text>
          ) : null}
          {m.tip ? (
            <Text dimColor italic wrap="wrap">
              {m.tip}
            </Text>
          ) : null}
          {m.chatOnly ? (
            <Text dimColor italic wrap="truncate-end">
              This chat only
            </Text>
          ) : null}
          {m.switchable || m.leftover ? null : (
            <Text dimColor wrap="wrap">
              {NOT_SWITCHABLE}
            </Text>
          )}
        </Box>
      )
      const head = (
        <Box flexDirection="row" gap={1}>
          {marker}
          {about}
        </Box>
      )
      if (!m.switchable) {
        return (
          <Box key={`row-${m.name}`} flexDirection="row" marginTop={1}>
            {head}
          </Box>
        )
      }
      // Every choice on its own row under the text, wrapping when the pane is narrow.
      if (m.modes) {
        const lit = litOf(json, m.name, m.modes)
        return (
          <Box key={`row-${m.name}`} flexDirection="column" marginTop={1}>
            {head}
            <Box key={`choices-${m.name}`} flexDirection="row" flexWrap="wrap" columnGap={2} marginLeft={tile} width={cols - tile}>
              {choicesOf(m.modes).map(choice => (
                <Button key={`mode-${m.name}-${choice}`} onPress={noop}>
                  {choice === lit ? <Text color={GOOD}>{`● ${titleCase(choice)}`}</Text> : <Text dimColor>{`○ ${titleCase(choice)}`}</Text>}
                </Button>
              ))}
            </Box>
          </Box>
        )
      }
      const buttonsRow = (
        <Box flexDirection="row" gap={1} marginLeft={narrow ? tile : 0}>
          {m.pane ? (
            off || hidden ? (
              <Text dimColor>Open</Text>
            ) : (
              <Button key={`open-${m.name}`} onPress={noop}>
                Open
              </Button>
            )
          ) : null}
          {m.hide ? (
            off ? (
              <Text dimColor>{hidden ? 'Hidden' : 'Shown'}</Text>
            ) : (
              <Button key={`show-${m.name}`} onPress={noop}>
                {hidden ? <Text dimColor>Hidden</Text> : <Text color={GOOD}>Shown</Text>}
              </Button>
            )
          ) : null}
          <Button key={`toggle-${m.name}`} onPress={noop}>
            {off ? <Text dimColor>Off</Text> : <Text color={GOOD}>On</Text>}
          </Button>
        </Box>
      )
      return narrow ? (
        <Box key={`row-${m.name}`} flexDirection="column" marginTop={1}>
          {head}
          {buttonsRow}
        </Box>
      ) : (
        <Box key={`row-${m.name}`} flexDirection="row" justifyContent="space-between" gap={1} marginTop={1}>
          {head}
          {buttonsRow}
        </Box>
      )
    }

    const sections = SECTIONS.map(section => {
      const items = list.filter(m => (m.leftover ? 'Other' : sectionOf(m.name)) === section)
      if (!items.length) return null
      const count = items.filter(m => !m.leftover).length
      return (
        <Box key={`section-${section}`} flexDirection="column" marginTop={1}>
          <Text bold wrap="truncate-end">
            {section}
            <Text dimColor>{count ? `  ${count}` : ''}</Text>
          </Text>
          {items.map(m => renderRow(m, section))}
        </Box>
      )
    })

    if (((await $.state.get(HELP)).value ?? '') === '1') {
      const groups = await helpGroups($)
      const nameW = Math.min(18, Math.max(...groups.flatMap(g => g.commands.map(c => c.name.length + 1)), 6))
      const descW = Math.max(10, cols - nameW - 1)
      return (
        <Box flexDirection="column" width={cols}>
          <Box flexDirection="row" gap={1}>
            <Text bold>Help</Text>
            <Text dimColor>{`${groups.reduce((n, g) => n + g.commands.length, 0)} commands`}</Text>
            <Button key="help" onPress={noop}>
              Back
            </Button>
          </Box>
          {groups.length ? null : (
            <Box marginTop={1}>
              <Text dimColor wrap="wrap">
                No mod has a command.
              </Text>
            </Box>
          )}
          {groups.map(g => (
            <Box key={`help-${g.mod}`} flexDirection="column" marginTop={1}>
              <Text bold wrap="truncate-end">
                {g.mod}
              </Text>
              {g.commands.map(c =>
                narrow ? (
                  <Box key={`cmd-${g.mod}-${c.name}`} flexDirection="column">
                    <Text wrap="truncate-end">{`/${c.name}`}</Text>
                    <Text dimColor wrap="wrap">
                      {c.description}
                    </Text>
                  </Box>
                ) : (
                  <Box key={`cmd-${g.mod}-${c.name}`} flexDirection="row" gap={1}>
                    <Box width={nameW}>
                      <Text wrap="truncate-end">{`/${c.name}`}</Text>
                    </Box>
                    <Box width={descW}>
                      <Text dimColor wrap="wrap">
                        {c.description}
                      </Text>
                    </Box>
                  </Box>
                ),
              )}
            </Box>
          ))}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" width={cols}>
        <Box flexDirection="row" gap={1}>
          <Text bold>Mods</Text>
          <Text dimColor>{`${live.length} found`}</Text>
          <Button key="help" onPress={noop}>
            Help
          </Button>
        </Box>
        <Box marginTop={1} flexDirection="column" borderStyle="round" paddingX={1} width={cols}>
          <Text bold>Now</Text>
          <Text wrap="truncate-end">{summary}</Text>
          {talking.map(m => (
            <Text key={`now-${m.name}`} color={TONE_COLOR[status[m.name]!.tone]} wrap="truncate-end">
              {`${m.title}: ${status[m.name]!.detail}`}
            </Text>
          ))}
          {leftovers.length ? (
            <Text color="yellow" wrap="wrap">
              {`${leftovers.length} old ${leftovers.length === 1 ? 'copy is' : 'copies are'} still running`}
            </Text>
          ) : null}
          {note ? (
            <Text color={note.startsWith('Could not') ? 'red' : GOOD} wrap="wrap">
              {note}
            </Text>
          ) : null}
        </Box>
        {sections}
        <Box marginTop={1} flexDirection="column">
          <Text dimColor wrap="wrap">
            Off means off in every chat. Hidden keeps it on but out of sight. Changes apply within 3 seconds.
          </Text>
          <Text dimColor wrap="wrap">
            Modes apply to every chat too.
          </Text>
          <Text dimColor wrap="wrap">
            New mods appear here by themselves.
          </Text>
        </Box>
      </Box>
    )
  })
}
