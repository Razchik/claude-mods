// Shared drawing for the band and the agents pane: text metrics, the pixel crab and its costumes.
// Copied from savvy-progress (johnnyvizz/claude-kit, MIT; see LICENSE), with the Hebrew mirroring left out.

export const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',sans-serif"

// Deterministic noise so the dither does not shimmer between redraws.
export const noise = (x: number, y: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
  return s - Math.floor(s)
}

export const xml = (s: string): string =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

export const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s)

// CJK, fullwidth forms and emoji advance about 1em; at 0.56em a Chinese title was sized at half its width and the bar drew over it.
// 中日韩文字、全角标点和 emoji 约占 1em；按 0.56em 算时中文标题宽度被低估近一半，进度条会压到标题上。
const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u

// Rough advance of system UI text, in em; good enough to size the title's slot.
const charEm = (ch: string): number =>
  WIDE.test(ch) ? 1 : /[\s.,:;'|!il1()[\]]/.test(ch) ? 0.3 : /[A-ZА-ЯЁmwшщжюМШЩЖЮ@%]/.test(ch) ? 0.72 : 0.56

export const textWidth = (s: string, size: number): number => [...s].reduce((w, ch) => w + charEm(ch) * size, 0)

// Cuts `s` to fit `maxW` pixels, with an ellipsis when it had to cut.
export const fitText = (s: string, size: number, maxW: number): string => {
  if (textWidth(s, size) <= maxW) return s
  let out = ''
  for (const ch of s) {
    if (textWidth(out + ch + '…', size) > maxW) break
    out += ch
  }
  return out + '…'
}

// ---------- The crab ----------

export const TIER_COLOR: Record<string, string> = {
  fable: '#7F77DD',
  heavy: '#D85A30',
  careful: '#BA7517',
  medium: '#378ADD',
  light: '#1D9E75',
  coder: '#8B7CF6',
  builder: '#F58A1F',
  designer: '#378ADD',
  reviewer: '#8C6A3F',
  planner: '#8E6BD1',
  tester: '#2BA89A',
  other: '#888780',
}

// A tier's colour; anything else is grey.
export const colorOf = (tier: string): string => TIER_COLOR[tier] ?? '#888780'

// `savvy-careful`, or `savvy-flow:savvy-careful` when the agents ship in a plugin.
// The job an agent was given, read from its type and its description: the first kind whose words appear.
const ROLES: [string, RegExp][] = [
  ['reviewer', /review|audit|critique|inspect|code.?smell|lint|proofread/],
  ['tester', /\btests?\b|testing|\bqa\b|verif|validat|assert|coverage|reproduc/],
  ['designer', /design|\bui\b|\bux\b|style|css|layout|mock.?up|logo|palette|paint|visual|icon|theme|colou?r/],
  ['builder', /build|compile|bundle|deploy|install|package|release|scaffold|\bci\b|pipeline|setup|set up/],
  ['planner', /plan|outline|draft|write|document|\bdocs?\b|readme|summar|brainstorm|idea|names?\b|list|research|roadmap|spec\b/],
  ['coder', /code|implement|fix|refactor|function|\bbug|script|patch|\bapi\b|feature|endpoint|\badd\b|rewrite|program/],
]

export const roleOf = (type: string, description = ''): string | null => {
  const text = `${type} ${description}`.toLowerCase()

  return ROLES.find(([, words]) => words.test(text))?.[0] ?? null
}

// `savvy-careful`, or `savvy-flow:savvy-careful` when the agents ship in a plugin. Any other agent is dressed
// for the job in its description, else for its model, so a plain subagent still gets a costume.
export const tierOf = (type: string, model = '', description = ''): string => {
  const bare = type.replace(/^[^:]*:/, '')
  const t = bare.replace(/^savvy-/, '').toLowerCase()
  if (Object.hasOwn(TIER_COLOR, t) && bare.startsWith('savvy-')) return t
  const role = type === 'Explore' ? null : roleOf(type, description)
  if (role) return role
  const family = /(fable|mythos|opus|sonnet|haiku)/i.exec(model)?.[1]?.toLowerCase()

  return family === 'haiku' ? 'light' : family === 'sonnet' ? 'medium' : family === 'opus' ? 'careful' : family === 'fable' || family === 'mythos' ? 'fable' : 'other'
}

// Pixel Clawd from DockCrab (Clawdy): a 24×18 crab on a 30×28 grid, one costume per tier.
// The body keeps the brand clay; the tier's color lives in the costume's accent.
export const CLAY = '#D97757'
export const INK = '#1F1E1D'

// `cls` puts a pixel in a named group: `bd` (the default) is the body and its
// costume, `la`/`lb` the leg pairs, anything else a prop with its own motion.
type Fill = (x: number, y: number, w: number, h: number, c: string, cls?: string) => void

const stamp = (f: Fill, x: number, y: number, rows: string[], map: Record<string, string>, cls?: string): void =>
  rows.forEach((row, dy) => [...row].forEach((ch, dx) => map[ch] && f(x + dx, y + dy, 1, 1, map[ch] ?? '', cls)))

// `armCls` lets a raised claw travel with the prop it holds.
const crabBody = (f: Fill, armFront = 0, armCls?: string): void => {
  f(7, 10, 16, 12, CLAY)
  f(3, 14, 4, 4, CLAY)
  f(23, 14 + armFront, 4, 4, CLAY, armCls)
  f(9, 12, 2, 2, INK)
  f(19, 12, 2, 2, INK)
  f(7, 22, 2, 4, CLAY, 'la')
  f(17, 22, 2, 4, CLAY, 'la')
  f(11, 22, 2, 4, CLAY, 'lb')
  f(21, 22, 2, 4, CLAY, 'lb')
}

// Pure CSS, run by the compositor: no redraws. Periods divide one second, so the
// once-a-second redraw of a running row restarts them in phase. Every crab walks;
// each costume adds its prop's own motion on top.
export const CRAB_CSS = `<style>
.run .la{animation:st .5s steps(1) infinite}.run .lb{animation:st .5s steps(1) infinite -.25s}
.run .bd{animation:bob .5s steps(1) infinite -.125s}
.run g{transform-box:fill-box}
@keyframes st{50%{transform:translateY(-1px)}}@keyframes bob{50%{transform:translateY(1px)}}
.c-fable.run{animation:float 1s ease-in-out infinite}
.c-fable.run .la,.c-fable.run .lb,.c-fable.run .bd{animation:none}
.c-fable.run .ant{animation:blink 1s steps(1) infinite}
.c-fable.run .star{animation:blink .5s steps(1) infinite -.25s}
@keyframes float{50%{transform:translateY(-2px)}}@keyframes blink{50%{opacity:.15}}
.c-heavy.run .it{animation:scan 1s steps(1) infinite}
.c-heavy.run .gl{animation:blink 1s steps(1) infinite -.5s}
@keyframes scan{25%{transform:translate(-1px,1px)}50%{transform:translate(-2px,2px)}75%{transform:translate(-1px,1px)}}
.c-careful.run .it{transform-origin:100% 100%;animation:twist .5s ease-in-out infinite}
@keyframes twist{50%{transform:rotate(-35deg)}}
.c-medium.run .pan{transform-origin:0 50%;animation:tilt 1s ease-in-out infinite}
.c-medium.run .egg{animation:flip 1s ease-in-out infinite}
@keyframes tilt{20%,40%{transform:rotate(-12deg)}}@keyframes flip{30%{transform:translateY(-5px) scaleY(-1)}60%{transform:translateY(0)}}
.c-light.run .la{animation-duration:.25s}.c-light.run .lb{animation-duration:.25s;animation-delay:-.125s}
.c-light.run .flag{transform-origin:0 50%;animation:wave .25s steps(1) infinite}
@keyframes wave{50%{transform:skewY(-12deg) scaleX(.85)}}
.c-explore.run .it{transform-origin:50% 100%;animation:fence .5s ease-in-out infinite}
@keyframes fence{50%{transform:rotate(25deg)}}
.c-coder.run .cur{animation:blink .5s steps(1) infinite}
.c-coder.run .it{animation:type .25s steps(1) infinite}
@keyframes type{50%{transform:translateY(-1px)}}
.c-builder.run .it{transform-origin:50% 100%;animation:hammer .5s ease-in-out infinite}
@keyframes hammer{50%{transform:rotate(-40deg)}}
.c-designer.run .it{animation:dab .5s ease-in-out infinite}
@keyframes dab{50%{transform:translate(-2px,2px)}}
.c-reviewer.run .it{animation:scan 1s steps(1) infinite}
.c-reviewer.run .gl{animation:blink 1s steps(1) infinite -.5s}
.c-planner.run .it{animation:write .5s steps(1) infinite}
@keyframes write{50%{transform:translate(-1px,1px)}}
.c-tester.run .bub{animation:rise 1s linear infinite}
@keyframes rise{0%{transform:translateY(3px);opacity:1}100%{transform:translateY(-3px);opacity:0}}
@media (prefers-reduced-motion: reduce){.run,.run g{animation:none!important}}
</style>`

const COSTUMES: Record<string, (f: Fill, t: string) => void> = {
  // Fable: astronaut in a glass dome; floats instead of walking, the antenna and the star blink.
  fable: (f, t) => {
    crabBody(f)
    f(6, 7, 18, 1, '#E6E8EE'); f(5, 8, 1, 14, '#E6E8EE'); f(24, 8, 1, 14, '#E6E8EE'); f(6, 22, 18, 1, '#C9CCD2')
    f(6, 8, 18, 14, 'rgba(169,214,245,.32)'); f(8, 9, 2, 1, '#fff'); f(8, 10, 1, 2, '#fff')
    f(14, 4, 2, 3, '#C9CCD2'); f(14, 2, 2, 2, t, 'ant'); f(13, 18, 4, 2, t)
    f(27, 3, 1, 3, '#F5C542', 'star'); f(26, 4, 3, 1, '#F5C542', 'star')
  },
  // Heavy: detective with a deerstalker; the magnifier sweeps and glints.
  heavy: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 3, ['......bbbbbb......', '....bbcbbcbbbb....', '...bbbbbbbbbbbb...', '..bcbbcbbcbbcbbb..', '.bbbbbbbbbbbbbbbb.', 'dddddddddddddddddd'], { b: '#7A4A26', c: '#A0703F', d: '#5A3519' })
    f(6, 9, 18, 1, t)
    stamp(f, 23, 1, ['.kkk.', 'k...k', 'k...k', 'k...k', '.kkk.'], { k: '#3A3A3C' }, 'it')
    f(24, 2, 3, 3, 'rgba(169,214,245,.7)', 'it'); f(25, 6, 1, 4, '#7A4A26', 'it'); f(24, 2, 1, 1, '#fff', 'gl')
  },
  // Careful: engineer in a hard hat; the wrench turns a bolt.
  careful: (f, t) => {
    crabBody(f)
    stamp(f, 6, 4, ['.....yyyyyyyy.....', '...yyyyyhhyyyyy...', '..yyyyyyhhyyyyyy..', '..yyyyyyhhyyyyyy..', '.yyyyyyyhhyyyyyyy.', 'dddddddddddddddddd'], { y: '#F5C542', h: '#FBE08A', d: '#C99A1E' })
    f(13, 5, 4, 2, t)
    stamp(f, 0, 10, ['.s.s', 'sss.', '.s..', '.s..'], { s: '#8E929A' }, 'it')
  },
  // Medium: chef, the toque traced from DockCrab's Sprites.chefHat; tosses the omelette.
  medium: (f, t) => {
    crabBody(f, -4, 'pan')
    stamp(f, 6, 0, ['........lll.......', '.......lllll......', '.wwwwgwwwwwwgwwwww', 'wwwwwwwwwwwwwwwwww', 'wwwwwwwwwwwwwwwwww', 'wwwwwgwwwwwggwwwww', '.wwwwgwwwwwggwwwww', '.dddbbbbbbbbbbbbb.', '.dddbbbbbbbbbbbbb.', '.dddbbbbbbbbbbbbb.'], { w: '#F4F3EE', l: '#F7F6F2', g: '#D2D1C8', b: t, d: '#B45F43' })
    f(22, 8, 7, 2, '#4A4A48', 'pan'); f(26, 10, 1, 1, '#4A4A48', 'pan'); f(24, 7, 3, 1, '#F5B731', 'egg')
  },
  // Light: racer in a helmet; runs at double pace, the checkered flag flutters.
  light: (f, t) => {
    crabBody(f, -4)
    stamp(f, 6, 5, ['....rrrrrrrrrr....', '..rrrrrrwwrrrrrr..', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.kkkkkkkkkkkkkkkkr'], { r: t, w: '#F8F6F1', k: INK })
    f(25, 1, 1, 9, '#8E929A')
    stamp(f, 26, 1, ['wkwk', 'kwkw', 'wkwk'], { w: '#F8F6F1', k: INK }, 'flag')
  },
  // Explore: pirate scouting the code; the cutlass fences.
  explore: f => {
    crabBody(f)
    stamp(f, 5, 3, ['.kk..............kk.', '.kkk....kkkk....kkk.', '..kkkkkkkwwkkkkkkk..', '..kkkkkkkkkkkkkkkk..', '.gggggggggggggggggg.'], { k: '#55514C', w: '#F8F6F1', g: '#F5C542' })
    f(7, 11, 11, 1, INK); f(18, 11, 4, 3, INK)
    f(27, 6, 1, 9, '#C9CCD2', 'it'); f(26, 15, 3, 1, '#7A4A26', 'it')
  },
  // Coder: dark headphones with violet cups, a laptop held in front of the belly (the cursor blinks).
  coder: (f, t) => {
    crabBody(f)
    f(8, 7, 14, 2, '#2E2E33'); f(7, 9, 1, 3, '#2E2E33'); f(22, 9, 1, 3, '#2E2E33')
    f(5, 9, 3, 6, '#2E2E33'); f(6, 10, 1, 4, t); f(22, 9, 3, 6, '#2E2E33'); f(23, 10, 1, 4, t)
    f(10, 15, 10, 5, '#C9CCD2', 'it'); f(11, 16, 8, 3, '#8E929A', 'it'); f(13, 16, 4, 3, '#8B7CF6', 'it'); f(15, 17, 1, 1, '#E6E1FF', 'cur'); f(9, 20, 12, 1, '#8E929A', 'it')
  },
  // Builder: yellow hard hat with an orange stripe; a small hammer in the left claw swings.
  builder: (f, t) => {
    crabBody(f)
    stamp(f, 7, 4, ['.....yyyyyyy.....', '...yyyyyooyyyyy..', '..yyyyyyooyyyyyy.', '..yyyyyyyyyyyyyy.', 'yyyyyyyyyyyyyyyyyy'], { y: '#F5C542', o: t })
    f(0, 12, 5, 2, '#8E929A', 'it'); f(1, 10, 2, 2, '#8E929A', 'it'); f(3, 13, 1, 3, '#7A4A26', 'it')
  },
  // Designer: red beret, a palette in the left claw, a blue-tipped brush raised in the right that dabs.
  designer: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 5, 5, ['......rrrrrr......', '...rrrrrrrrrrrr...', '.rrrrrrrrrrrrrrrr.', 'dddddddddddddddddd'], { r: '#D14B52', d: '#A33940' })
    f(0, 12, 6, 5, '#E8C78A'); f(1, 13, 1, 1, '#E24B4A'); f(3, 13, 1, 1, '#378ADD'); f(2, 15, 1, 1, '#F5C542'); f(4, 15, 1, 1, '#6BCB77')
    f(27, 4, 1, 8, '#C79A63', 'it'); f(26, 0, 3, 4, t, 'it')
  },
  // Reviewer: old-school detective in a checked deerstalker; the magnifier sweeps and glints.
  reviewer: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 3, ['......bbbbbb......', '....bbcbbcbbbb....', '...bbbbbbbbbbbb...', '..bcbbcbbcbbcbbb..', '.bbbbbbbbbbbbbbbb.', 'dddddddddddddddddd'], { b: '#7A4A26', c: '#A0703F', d: '#5A3519' })
    stamp(f, 23, 1, ['.kkk.', 'k...k', 'k...k', 'k...k', '.kkk.'], { k: '#3A3A3C' }, 'it')
    f(24, 2, 3, 3, 'rgba(169,214,245,.7)', 'it'); f(25, 6, 1, 4, '#7A4A26', 'it'); f(24, 2, 1, 1, '#fff', 'gl')
  },
  // Planner: the author, in round glasses with a notebook, writing with a quill.
  planner: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 8, 11, ['kkkk', 'k..k', 'k..k', 'kkkk'], { k: t }); stamp(f, 18, 11, ['kkkk', 'k..k', 'k..k', 'kkkk'], { k: t }); f(12, 12, 6, 1, t)
    f(11, 17, 8, 4, '#F4E7C1'); f(12, 18, 6, 1, '#B8A06A'); f(12, 20, 4, 1, '#B8A06A')
    stamp(f, 24, 3, ['...ww', '..www', '.www.', 'www..', 'k....'], { w: '#F4F3EE', k: INK }, 'it')
  },
  // Tester: lab coat and goggles, a flask that bubbles.
  tester: (f, t) => {
    crabBody(f, -4, 'it')
    f(7, 17, 16, 5, '#F4F3EE'); f(14, 17, 2, 5, '#C9CCD2')
    stamp(f, 8, 11, ['kkkk', 'kllk', 'kllk', 'kkkk'], { k: '#3A3A3C', l: 'rgba(120,220,200,.6)' }); stamp(f, 18, 11, ['kkkk', 'kllk', 'kllk', 'kkkk'], { k: '#3A3A3C', l: 'rgba(120,220,200,.6)' })
    f(12, 12, 6, 2, '#3A3A3C'); f(7, 12, 1, 2, t); f(22, 12, 1, 2, t)
    f(25, 5, 2, 3, '#C9CCD2', 'it'); stamp(f, 23, 8, ['.gggg.', 'gggggg', 'gggggg'], { g: t }, 'it'); f(25, 3, 1, 1, t, 'bub'); f(27, 4, 1, 1, t, 'bub')
  },
  other: f => crabBody(f),
}

export const costumeOf = (type: string, model = '', description = ''): string => (type === 'Explore' ? 'explore' : tierOf(type, model, description))

export const CRAB_SCALE = 1.1
// The crab's drawing grid is 30 units wide, props included.
export const CRAB_BOX = 30

// Body and props nest inside `bd` so a prop rides the bob and adds its own motion;
// legs stay outside it and step on their own. `mirror` flips the crab inside its
// own box (x .. x + CRAB_BOX * scale) so it faces left.
export const crab = (x: number, y: number, costume: string, dim = false, isWalking = false, scale = CRAB_SCALE, mirror = false): string => {
  const groups = new Map<string, string[]>([['bd', []]])
  const f: Fill = (cx, cy, w, h, c, cls = 'bd') => {
    if (!groups.has(cls)) groups.set(cls, [])
    groups.get(cls)?.push(`<rect x="${cx}" y="${cy}" width="${w}" height="${h}" fill="${c}"/>`)
  }
  const draw = COSTUMES[costume] ?? ((g: Fill) => crabBody(g))
  draw(f, colorOf(costume))
  const group = (cls: string) => `<g class="${cls}">${(groups.get(cls) ?? []).join('')}</g>`
  const props = [...groups.keys()].filter(k => k !== 'bd' && k !== 'la' && k !== 'lb')
  const body = `<g class="bd">${(groups.get('bd') ?? []).join('')}${props.map(group).join('')}</g>`
  const place = mirror ? `translate(${x + CRAB_BOX * scale},${y}) scale(${-scale},${scale})` : `translate(${x},${y}) scale(${scale})`
  return `<g transform="${place}" opacity="${dim ? 0.45 : 1}" shape-rendering="crispEdges"><g class="c-${costume}${isWalking ? ' run' : ''}">${body}${group('la')}${group('lb')}</g></g>`
}
