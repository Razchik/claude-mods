// Changed for claude-mods (2026-12-06): new file, the same in command-guard and checkpoint.
// Review round 2: `{ … }` script blocks get their own word (BLOCK); ForEach-Object reads only with blocks; git --output writes.
// Review round 1: dot-sourcing and `&` only at a command's own place (marked `isInvoked`); no parameter is another's value.
//
// Reads a PowerShell command line closely enough to find each command in it. Quoted text is
// text: '…' (with '' for a quote) and "…" (with `x and "" escapes). A backtick before a newline
// joins two lines; before any other character it is that character. `;`, `|`, `&&`, `||` and
// newlines end a command. What runs inside `( … )`, `$( … )`, `@( … )` and `{ … }` is read as
// commands of its own, and stands as one unresolved word (`$(…)`) in the command around it, so
// `Remove-Item $(…) -Recurse -Force` still reads as a recursive delete of a path only known at run
// time. `<# … #>` and `#` to the line's end are comments. Commas outside quotes are kept as
// COMMA, so `a,'b,c'` splits into two paths and not three.

export const COMMA = '\u0001'
// A word that stands for what a `( … )`, `$( … )` or `{ … }` gives: always a value only known at run time.
export const SUBEXPR = '$(…)'
// Review round 2: a word that stands for a script block `{ … }`, whose commands are read on their own. Not a value:
// `& { … }` runs the block, and a block passed to a parameter is code, not a path.
export const BLOCK = '${…}'

// One word: `isParam` for an unquoted -Name (PowerShell also takes en and em dashes for the hyphen).
export type PsWord = { text: string; isParam: boolean }
// One command: its words, where its redirects write, and whether a pipe feeds it. `isInvoked`: it was run through the
// call operator `&` or dot-sourced with `.`, so its first word may be a value only known at run time (`& $cmd`).
export type PsSegment = { words: PsWord[]; redirects: string[]; isPiped: boolean; isInvoked?: boolean }

const SINGLE = new Set(["'", '\u2018', '\u2019', '\u201a', '\u201b'])
const DOUBLE = new Set(['"', '\u201c', '\u201d', '\u201e'])
const DASHES = /^[\u2013\u2014\u2015]/
const BLANK = new Set([' ', '\t', '\f', '\v', '\u00a0'])
// Deeper than this, nested ( ) and { } are not read: the whole rest stays one unresolved word.
const MAX_NEST = 32

/** The index of the bracket closing the one at `open`, past quotes; the text's end when there is none. */
function closeOf(src: string, open: number): number {
  const opener = src[open]
  const closer = opener === '(' ? ')' : '}'
  let depth = 0
  for (let i = open; i < src.length; i += 1) {
    const c = src[i] ?? ''
    if (c === '`') i += 1
    else if (SINGLE.has(c)) {
      i += 1
      while (i < src.length && !(SINGLE.has(src[i] ?? '') && !SINGLE.has(src[i + 1] ?? ''))) i += SINGLE.has(src[i] ?? '') ? 2 : 1
    } else if (DOUBLE.has(c)) {
      i += 1
      while (i < src.length && !(DOUBLE.has(src[i] ?? '') && !DOUBLE.has(src[i + 1] ?? ''))) i += src[i] === '`' || DOUBLE.has(src[i] ?? '') ? 2 : 1
    } else if (c === opener) depth += 1
    else if (c === closer && --depth === 0) return i
  }

  return src.length
}

/** Every command of a PowerShell line, the ones inside brackets after the command they sit in. */
export function psSegments(src: string, nest = 0): PsSegment[] {
  const segments: PsSegment[] = []
  const inner: PsSegment[] = []
  let words: PsWord[] = []
  let redirects: string[] = []
  let isPiped = false
  let isInvoked = false
  let cur = ''
  let has = false
  let isQuotedStart = false
  let isRedirect = false

  const endWord = (): void => {
    if (!has) return
    if (isRedirect) {
      if (cur !== '') redirects.push(cur.split(COMMA).join(','))
      isRedirect = false
    } else {
      const text = !isQuotedStart && DASHES.test(cur) ? `-${cur.slice(1)}` : cur
      words.push({ text, isParam: !isQuotedStart && /^-[A-Za-z?]/.test(text) })
    }
    cur = ''
    has = false
    isQuotedStart = false
  }
  const endSegment = (piped: boolean): void => {
    endWord()
    isRedirect = false
    if (words.length > 0 || redirects.length > 0) segments.push({ words, redirects, isPiped, ...(isInvoked ? { isInvoked } : {}) })
    words = []
    redirects = []
    isPiped = piped
    isInvoked = false
  }
  const start = (quoted: boolean): void => {
    if (!has) isQuotedStart = quoted
    has = true
  }

  for (let i = 0; i < src.length; i += 1) {
    const c = src[i] ?? ''
    const next = src[i + 1] ?? ''
    if (SINGLE.has(c)) {
      start(true)
      let j = i + 1
      for (; j < src.length; j += 1) {
        if (SINGLE.has(src[j] ?? '')) {
          if (SINGLE.has(src[j + 1] ?? '')) {
            cur += "'"
            j += 1
            continue
          }
          break
        }
        cur += src[j]
      }
      i = j
    } else if (DOUBLE.has(c)) {
      start(true)
      let j = i + 1
      for (; j < src.length; j += 1) {
        const d = src[j] ?? ''
        if (d === '`') {
          j += 1
          if (j < src.length) cur += src[j]
          continue
        }
        if (DOUBLE.has(d)) {
          if (DOUBLE.has(src[j + 1] ?? '')) {
            cur += '"'
            j += 1
            continue
          }
          break
        }
        // `$( … )` inside double quotes still runs.
        if (d === '$' && src[j + 1] === '(' && nest < MAX_NEST) {
          const end = closeOf(src, j + 1)
          inner.push(...psSegments(src.slice(j + 2, end), nest + 1))
          cur += SUBEXPR
          j = end
          continue
        }
        cur += d
      }
      i = j
    } else if (c === '`') {
      if (next === '\n') {
        endWord()
        i += 1
      } else if (next === '\r' && src[i + 2] === '\n') {
        endWord()
        i += 2
      } else if (next !== '') {
        start(false)
        cur += next
        i += 1
      }
    } else if (c === '<' && next === '#') {
      const end = src.indexOf('#>', i + 2)
      i = end === -1 ? src.length : end + 1
    } else if (c === '#' && !has) {
      const newline = src.indexOf('\n', i)
      i = (newline === -1 ? src.length : newline) - 1
    } else if (BLANK.has(c) || c === '\r') {
      endWord()
    } else if (c === '\n' || c === ';') {
      endSegment(false)
    } else if ((c === '&' && next === '&') || (c === '|' && next === '|')) {
      endSegment(false)
      i += 1
    } else if (c === '|') {
      endSegment(true)
    } else if (c === '(' || c === '{') {
      // `$(`, `@(` and `@{` belong to the bracket: the word they start is the bracket's value.
      const isValue = cur.endsWith('$') || cur.endsWith('@')
      if (isValue) cur = cur.slice(0, -1)
      const end = nest < MAX_NEST ? closeOf(src, i) : src.length
      if (nest < MAX_NEST) inner.push(...psSegments(src.slice(i + 1, end), nest + 1))
      start(false)
      // A bare `{ … }` is a script block, its commands read above; `( … )`, `$( … )`, `@{ … }` are values.
      cur += c === '{' && !isValue ? BLOCK : SUBEXPR
      i = end
    } else if (c === ')' || c === '}') {
      endWord()
    } else if (c === ',') {
      start(false)
      cur += COMMA
    } else if (c === '>' || (!has && /[0-9*]/.test(c) && next === '>')) {
      endWord()
      let j = c === '>' ? i + 1 : i + 2
      if (src[j] === '>') j += 1
      if (src[j] === '&') {
        // `2>&1`: into another stream, not a file.
        j += 1
        while (/[0-9]/.test(src[j] ?? '')) j += 1
      } else {
        isRedirect = true
        while (BLANK.has(src[j] ?? '')) j += 1
      }
      i = j - 1
    } else if (c === '&' && !has && words.length === 0) {
      isInvoked = true
      // The call operator (`& git …`): not a word.
    } else if (c === '&' && !has) {
      // PowerShell 7's `&` after a command runs it as a job: the command ends here.
      endSegment(false)
    } else if (c === '.' && !has && words.length === 0 && BLANK.has(next)) {
      isInvoked = true
      // Dot-sourcing (`. ./script.ps1`): the word after it is what runs.
    } else {
      start(false)
      cur += c
    }
  }
  endSegment(false)

  return [...segments, ...inner]
}

/** `Remove-Item`, `rm`, `C:\…\git.exe`, `Microsoft.PowerShell.Management\Remove-Item`: the name in lower case. */
export const psName = (word: string): string =>
  (word.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.(?:exe|cmd|bat|com)$/, '')

/** A word as it would print: the commas put back. */
export const plain = (word: string): string => word.split(COMMA).join(',')

/** A word's items: `a,b` is two. */
export const items = (word: string): string[] => word.split(COMMA).map(part => part.trim()).filter(part => part !== '')

export type ParamSpec = { valued: readonly string[]; switches: readonly string[]; aliases?: Readonly<Record<string, string>> }
export type Parsed = { named: Map<string, string | boolean>; positional: string[]; isPiped?: boolean }

// Parameters every cmdlet takes.
const COMMON_VALUED = ['erroraction', 'warningaction', 'informationaction', 'errorvariable', 'warningvariable', 'informationvariable', 'outvariable', 'outbuffer', 'pipelinevariable']
const COMMON_SWITCHES = ['verbose', 'debug', 'whatif', 'confirm']
const COMMON_ALIASES: Record<string, string> = { ea: 'erroraction', wa: 'warningaction', infa: 'informationaction', ev: 'errorvariable', wv: 'warningvariable', iv: 'informationvariable', ov: 'outvariable', ob: 'outbuffer', pv: 'pipelinevariable', vb: 'verbose', db: 'debug', wi: 'whatif', cf: 'confirm' }

/** The full parameter a typed one names: an alias, the whole name, or a prefix only one name starts with. */
function fullName(typed: string, spec: ParamSpec): string | null {
  const all = [...spec.valued, ...spec.switches, ...COMMON_VALUED, ...COMMON_SWITCHES]
  const alias = spec.aliases?.[typed] ?? COMMON_ALIASES[typed]
  if (alias !== undefined) return alias
  if (all.includes(typed)) return typed
  const found = [...new Set(all.filter(name => name.startsWith(typed)))]

  return found.length === 1 ? (found[0] ?? null) : null
}

const FALSE = /^\$?(?:false|0)$/i

/** A cmdlet's arguments: named parameters by full name (a switch is true or false) and the positional words. */
export function parseParams(args: readonly PsWord[], spec: ParamSpec): Parsed {
  const named = new Map<string, string | boolean>()
  const positional: string[] = []
  const valued = new Set([...spec.valued, ...COMMON_VALUED])
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i]
    if (word === undefined) continue
    if (!word.isParam) {
      positional.push(word.text)
      continue
    }
    const colon = word.text.indexOf(':')
    const typed = (colon === -1 ? word.text.slice(1) : word.text.slice(1, colon)).toLowerCase()
    const glued = colon === -1 ? undefined : word.text.slice(colon + 1)
    const name = fullName(typed, spec)
    // An unknown or ambiguous parameter: PowerShell refuses the line, so nothing is taken as its value.
    if (name === null) continue
    if (valued.has(name)) {
      // A parameter is never another's value: `-Path -Recurse` leaves -Recurse a switch.
      const following = args[i + 1]
      const isTaken = glued === undefined && following !== undefined && !following.isParam
      const value = glued ?? (isTaken ? following.text : '')
      if (isTaken) i += 1
      named.set(name, value)
    } else {
      named.set(name, glued === undefined ? true : !FALSE.test(glued.trim()))
    }
  }

  return { named, positional }
}

export const isOn = (parsed: Parsed, name: string): boolean => parsed.named.get(name) === true

/** A named parameter's value as text, or undefined. */
export function valueOf(parsed: Parsed, name: string): string | undefined {
  const value = parsed.named.get(name)

  return typeof value === 'string' ? value : undefined
}

/** A redirect target that keeps nothing: `$null`, or cmd's `nul`. */
export const isHarmlessTarget = (target: string): boolean => /^\$null$/i.test(target) || /^nul(?::)?$/i.test(target)

// Commands that only read or print, so a line made of them alone changes no file.
export const PS_READERS = new Set([
  'get-childitem', 'gci', 'ls', 'dir', 'get-content', 'gc', 'cat', 'type', 'select-string', 'sls', 'get-item', 'gi',
  'get-itemproperty', 'gp', 'get-itempropertyvalue', 'gpv', 'get-location', 'gl', 'pwd', 'test-path', 'resolve-path', 'rvpa',
  'get-command', 'gcm', 'get-help', 'help', 'get-process', 'gps', 'ps', 'get-service', 'gsv', 'get-date', 'get-filehash',
  'measure-object', 'measure', 'select-object', 'select', 'where-object', 'where', '?', 'sort-object', 'sort', 'group-object',
  'group', 'format-table', 'ft', 'format-list', 'fl', 'format-wide', 'fw', 'out-string', 'out-host', 'oh', 'out-null',
  'write-output', 'echo', 'write', 'write-host', 'write-verbose', 'convertto-json', 'convertfrom-json', 'compare-object',
  'get-member', 'gm', 'get-variable', 'gv', 'get-alias', 'gal', 'get-psdrive', 'gdr', 'get-acl', 'join-path', 'split-path',
  'get-history', 'foreach-object', '%', 'get-unique', 'get-culture', 'get-host', 'get-module', 'gmo', 'get-psprovider',
  'get-computerinfo', 'get-ciminstance', 'get-wmiobject', 'gwmi', 'get-netipaddress', 'get-eventlog', 'get-winevent',
  'test-connection', 'get-random', 'convertto-csv', 'convertfrom-csv', 'convertto-html', 'convertto-xml', 'select-xml',
  'cd', 'chdir', 'sl', 'set-location', 'push-location', 'pushd', 'pop-location', 'popd', 'start-sleep', 'sleep',
  'where.exe', 'findstr', 'tree', 'whoami', 'hostname', 'more', 'fc',
])

const GIT_READERS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'grep', 'describe', 'shortlog', 'cat-file', 'for-each-ref', 'reflog', 'remote', 'config', 'branch', 'version', '--version', 'help'])
// Options of git's own, before its command, that take a value.
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])

function isReadingGit(args: readonly PsWord[]): boolean {
  let at = 0
  while (at < args.length && (args[at]?.text ?? '').startsWith('-')) at += GIT_VALUED.has(args[at]?.text ?? '') ? 2 : 1
  const verb = args[at]?.text ?? ''
  // `git branch -D x`, `git branch new`, `git remote add`, `git config x y` write.
  const rest = args.slice(at + 1).map(word => word.text)
  if (verb === 'branch') return rest.every(word => /^-(?:a|r|v|vv|l|-list|-all|-remotes|-show-current)$/.test(word))
  if (verb === 'remote') return rest.length === 0 || ['-v', 'show', 'get-url'].includes(rest[0] ?? '')
  if (verb === 'config') return rest.some(word => ['--get', '--list', '-l', '--get-all', '--get-regexp'].includes(word))

  // `git log --output=x`, `git diff --output x` write a file.
  if (rest.some(word => word.startsWith('--output'))) return false

  return GIT_READERS.has(verb)
}

// Review round 2: -Process, -Begin, -End and the like each followed by a block, or bare blocks: nothing else.
const BLOCK_PARAMS = /^-(?:p|pr|pro|proc|proce|proces|process|b|be|beg|begi|begin|e|en|end|rem|remainingscripts|parallel)$/i
export function isBlocksOnly(args: readonly PsWord[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i]
    if (word === undefined) continue
    if (word.isParam && BLOCK_PARAMS.test(word.text) && args[i + 1]?.text === BLOCK) i += 1
    else if (word.text !== BLOCK) return false
  }

  return true
}

/** A PowerShell line made only of commands that read or print, with no redirect into a file. */
export function isPsReadOnly(command: string): boolean {
  if (command.trim() === '') return true
  const segments = psSegments(command)
  for (const segment of segments) {
    if (segment.redirects.some(target => !isHarmlessTarget(target))) return false
    const [first, ...rest] = segment.words
    if (first === undefined) continue
    // A bare value (`$x`, `"text"`, a bracket's value) prints itself; an assignment writes a variable only.
    if (first.text === SUBEXPR || first.text === BLOCK) continue
    // A lone value (`$_.Name`, `$x`) only prints itself; a method call on it (`$_.Delete()`) carries a bracket.
    if (first.text.startsWith('$') && !first.text.includes(SUBEXPR) && rest.length === 0) continue
    const name = psName(first.text)
    if (name === 'git') {
      if (!isReadingGit(rest)) return false
      continue
    }
    if (!PS_READERS.has(name)) return false
    // ForEach-Object reads only when it runs script blocks (read on their own): a member name (`% Delete`,
    // `-MemberName MoveTo`) or -ArgumentList calls a method, which may delete, move or write.
    if ((name === 'foreach-object' || name === '%') && !isBlocksOnly(rest)) return false
    // `-OutFile` writes a file whatever the command.
    if (rest.some(word => word.isParam && /^-outf/i.test(word.text))) return false
  }

  return true
}
