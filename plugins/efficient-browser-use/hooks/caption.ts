// A caption for each card in the pane: what the picture is of. It reads only what the tool call said
// (its inputs) and what the tool answered in words (page title or address), never the picture, and
// it never repeats text the person typed, since that may be a password.
type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A caption stays one short line, so a narrow pane keeps it to two lines at most. */
export const CAPTION_MAX = 100

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1)).trimEnd()}…` : s)
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

/** example.com/login: the host and path, without the scheme, query or fragment (they can carry tokens). */
export function shortUrl(raw: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]+)([^?#\s]*)/i.exec(raw.trim())
  if (!m) return ''
  const host = m[1]!.replace(/^.*@/, '').replace(/^www\./i, '')
  const path = (m[2] ?? '').replace(/\/+$/, '')
  return cut(`${host}${path}`, 48)
}

const TITLE = /^\s*(?:page\s+)?title\s*[:=]\s*(.+)$/im
const URL_IN_TEXT = /\bhttps?:\/\/[^\s)"'<>\]]+/i

/** The page the tool said it was on: its title if the answer gave one, else its address. */
export function pageOf(input: Obj, texts: string[]): string {
  const all = texts.join('\n')
  const t = TITLE.exec(all)
  if (t) {
    const title = clean(t[1]!)
    if (title && !/^https?:\/\//i.test(title)) return cut(title, 40)
  }
  const fromText = URL_IN_TEXT.exec(all)?.[0]
  return shortUrl(fromText ?? '') || (typeof input.url === 'string' ? shortUrl(input.url) : '')
}

const CLICKS: Record<string, string> = {
  left_click: 'click',
  click: 'click',
  right_click: 'right-click',
  middle_click: 'middle-click',
  double_click: 'double-click',
  triple_click: 'triple-click',
  left_click_drag: 'drag',
  hover: 'hover',
  mouse_move: 'mouse move',
}

/** What a click was on: the element's own words when the tool gave them, else where it landed. */
function target(a: Obj): string {
  for (const k of ['element', 'selector', 'label']) {
    const v = a[k]
    if (typeof v === 'string' && v.trim()) return ` on '${cut(clean(v), 30)}'`
  }
  const c = a.coordinate ?? a.position
  if (Array.isArray(c) && c.length >= 2 && c.every(n => typeof n === 'number')) return ` at ${Math.round(c[0] as number)},${Math.round(c[1] as number)}`
  return ''
}

/** The words for one action: "click on 'Sign in'", "scroll down". '' for a plain screenshot or zoom. */
export function actionWords(a: Obj): string {
  const act = typeof a.action === 'string' ? a.action : ''
  if (act in CLICKS) return `${CLICKS[act]}${target(a)}`
  if (act === 'type') return 'typing'
  if (act === 'key') return typeof a.text === 'string' && a.text.length > 0 && a.text.length <= 20 ? `key ${a.text}` : 'key press'
  if (act === 'scroll') return `scroll${typeof a.scroll_direction === 'string' ? ` ${a.scroll_direction}` : ''}`
  if (act === 'scroll_to') return 'scroll'
  if (act === 'wait') return 'waiting'
  if (act === 'screenshot' || act === 'zoom') return ''
  if (act) return act.replace(/_/g, ' ')
  if (typeof a.url === 'string' && a.url) return `navigating to ${shortUrl(a.url) || 'a page'}`
  // A tool with its own verb: playwright's browser_click, browser_navigate, browser_press_key.
  const verb = (String(a.name ?? '').split('__').pop() ?? '').replace(/^browser_/i, '').toLowerCase()
  if (verb in CLICKS) return `${CLICKS[verb]}${target(a)}`
  if (verb === 'navigate') return 'navigating'
  if (verb === 'navigate_back') return 'going back'
  if (verb === 'type' || verb === 'fill' || verb === 'fill_form') return 'typing'
  if (verb === 'press_key') return 'key press'
  if (verb === 'scroll') return 'scroll'
  return ''
}

/** In a batch, the action each picture follows: the last one before its screenshot or zoom. */
function batchAction(actions: unknown[], index: number, count: number): { action: Obj | null; zoom: boolean } {
  const pics: Array<{ before: Obj | null; zoom: boolean }> = []
  let last: Obj | null = null
  for (const item of actions) {
    const a: Obj = isObj(item) && isObj(item.input) ? { ...item.input, ...(typeof item.name === 'string' ? { name: item.name } : {}) } : isObj(item) ? item : {}
    if (a.action === 'screenshot' || a.action === 'zoom') pics.push({ before: last, zoom: a.action === 'zoom' })
    else last = a
  }
  const pick = pics.length === count ? pics[index] : undefined
  return pick ? { action: pick.before, zoom: pick.zoom } : { action: last, zoom: false }
}

/**
 * "after click on 'Sign in' - example.com/login". tool: the tool's name; input: the call's inputs;
 * texts: the words the tool answered with; index and count: which of the call's pictures this is.
 */
export function captionFor(tool: string, input: Obj, texts: string[], index = 0, count = 1): string {
  let what: string
  if (Array.isArray(input.actions)) {
    const { action, zoom } = batchAction(input.actions, index, count)
    const words = action ? actionWords(action) : ''
    what = zoom ? (words ? `zoom after ${words}` : 'zoom') : words ? `after ${words}` : 'screenshot'
  } else if (tool === 'Read' && typeof input.file_path === 'string') {
    const base = input.file_path.replace(/\\/g, '/').split('/').pop() ?? ''
    what = base ? `picture file ${cut(base, 40)}` : 'picture file'
  } else if (input.action === 'zoom') {
    what = 'zoom'
  } else {
    const words = actionWords({ ...input, name: input.name ?? tool })
    what = words ? `after ${words}` : 'screenshot'
  }
  const page = tool === 'Read' ? '' : pageOf(input, texts)
  return cut(page ? `${what} - ${page}` : what, CAPTION_MAX)
}
