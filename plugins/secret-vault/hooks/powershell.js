// Secret Vault's PowerShell side. Two questions, each answered so that a doubt
// counts against the command:
//
//  1. psRestoreSafe: may this command get the real value behind a placeholder?
//     Only when every command in it is on a short list of local commands, it
//     runs nothing it builds at run time, and it names no git, gh, commit,
//     push or publish anywhere, quoted text included. Anything else keeps the
//     placeholder as written.
//  2. psGitPlan: does it commit, push or stage a .env, and in which folders?
//     A command that could run git through something the guard can't read
//     (Invoke-Expression, a script block, Start-Process ...) is scanned as a
//     commit and a push; one it can't read at all (-EncodedCommand) is refused.

// ` before a newline joins two lines; ` before anything else is that character
export function psFlat(src) {
  return String(src).replace(/`\r?\n/g, ' ').replace(/`(.)/g, '$1')
}

// PowerShell reads curly quotes as quotes and long dashes as dashes
const SMART = /[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u2013\u2014\u2015]/

// ------------------------------------------------------------ 1. restore

// Words that keep the placeholder wherever they appear, quoted text included
const FORBIDDEN = /(?<![\w-])(?:git|gh|hub|commit|push|publish|send-email|upload)(?:\.exe)?(?![\w-])/i
// \\server\share: a write there leaves the machine
const UNC = /(?:^|[\s'"=(,:])\\\\[^\\\s]/

const LOCAL_COMMANDS = new Set(
  `set-content add-content ac out-file new-item ni write-output write echo write-host write-verbose write-warning
  write-error get-content gc cat type select-string sls get-childitem gci ls dir test-path join-path split-path
  resolve-path get-location gl pwd set-location sl cd chdir push-location pushd pop-location popd get-date
  start-sleep sleep convertto-json convertfrom-json select-object select where-object where ? foreach-object %
  sort-object sort measure-object measure format-table ft format-list fl out-string out-null set-item si get-item
  gi remove-item ri rm del erase rmdir rd copy-item copy cp cpi move-item move mv mi rename-item ren rni mkdir md
  clear-host cls clear`.split(/\s+/),
)
// Interpreters run a script file only: no inline code, no code piped in
const INTERPRETERS = new Set(['node', 'python', 'python3', 'py', 'deno', 'bun', 'ruby', 'php', 'tsx', 'ts-node'])
const SCRIPT_FILE = /\.(?:m?js|cjs|m?ts|py|rb|php)$/i
const INLINE_CODE = /^-(?:[ecmpi]|-eval|-print|-interactive)/i
// Commands that write a file: with an interpreter in the same command, the
// file could be the code it runs
const WRITERS = new Set(['set-content', 'add-content', 'ac', 'out-file', 'new-item', 'ni', 'copy-item', 'copy', 'cp', 'cpi', 'move-item', 'move', 'mv', 'mi', 'rename-item', 'ren', 'rni', 'set-item', 'si', 'mkdir', 'md'])
const KEYWORDS = new Set(['if', 'elseif', 'else', 'foreach', 'for', 'while', 'do', 'until', 'switch', 'try', 'catch', 'finally', 'return', 'throw', 'exit', 'break', 'continue', 'param', 'begin', 'process', 'end', 'in'])

const commandName = (word) =>
  word
    .replace(/^.*[\\/]/, '')
    .toLowerCase()
    .replace(/\.(?:exe|com)$/, '')

/**
 * The commands a PowerShell command runs, read the way PowerShell reads them:
 * statements, pipelines, ( ), { }, $( ) in and out of double quotes, here-strings.
 * Answers { commands: [{ name, args, isPiped }], writes, bad } where `bad` says
 * why the command can't be read as plain local commands (a type, a method call,
 * & on a built name, a dot-source ...).
 */
export function psCommands(src) {
  const s = String(src).replace(/`\r?\n/g, ' ')
  const commands = []
  let writes = false
  let redirects = false
  let bad = null
  let i = 0
  const fail = (why) => {
    bad ??= why
  }

  // A quoted string at i: '...' or "..." (with $( ) read as code), or a here-string
  function quoted() {
    const q = s[i]
    if (q === "'") {
      for (i++; i < s.length; i++) {
        if (s[i] === "'" && s[i + 1] === "'") i++
        else if (s[i] === "'") break
      }
      i++
      return
    }
    for (i++; i < s.length && !bad; ) {
      if (s[i] === '`') i += 2
      else if (s[i] === '"' && s[i + 1] === '"') i += 2
      else if (s[i] === '"') break
      else if (s[i] === '$' && s[i + 1] === '(') {
        i += 2
        statements(')')
      } else i++
    }
    i++
  }
  function hereString() {
    const q = s[i + 1]
    const end = s.indexOf(`\n${q}@`, i)
    const body = end < 0 ? s.slice(i + 2) : s.slice(i + 2, end)
    if (q === '"' && /\$\(/.test(body)) {
      // its $( ) runs: read the body as a double-quoted string
      const inner = psCommands(`"${body.replace(/"/g, '""')}"`)
      commands.push(...inner.commands)
      if (inner.bad) fail(inner.bad)
      writes ||= inner.writes
    }
    i = end < 0 ? s.length : end + 3
  }
  // A variable: $x, ${x}, $env:X, then .Prop or [index]; a method call or :: is refused
  function variable() {
    i++
    if (s[i] === '{') {
      const end = s.indexOf('}', i)
      i = end < 0 ? s.length : end + 1
    } else while (i < s.length && /[\w:?^$]/.test(s[i])) i++
    for (;;) {
      if (s[i] === '.' && /[A-Za-z_]/.test(s[i + 1] || '')) {
        i++
        while (i < s.length && /\w/.test(s[i])) i++
        if (s[i] === '(') return fail('a method call')
      } else if (s[i] === ':' && s[i + 1] === ':') return fail('a static call (::)')
      else if (s[i] === '[') {
        const end = s.indexOf(']', i)
        if (end < 0 || /[(${]/.test(s.slice(i, end))) return fail('an index that runs code')
        i = end + 1
      } else return
    }
  }
  // A bare word (a command name or an argument), with quotes and $( ) inside it
  function bareword() {
    const start = i
    while (i < s.length && !bad) {
      const ch = s[i]
      if (/[\s;|&(){}]/.test(ch)) break
      if (ch === '`') i += 2
      else if (ch === "'" || ch === '"') quoted()
      else if (ch === '$' && s[i + 1] === '(') {
        i += 2
        statements(')')
      } else if (ch === ':' && s[i + 1] === ':') {
        fail('a static call (::)')
        break
      } else i++
    }
    return s.slice(start, i)
  }

  // Statements up to `closer` (')' or '}') or the end
  function statements(closer) {
    let cur = null
    let atCommand = true
    let isPiped = false
    const end = () => {
      if (cur) commands.push(cur)
      cur = null
    }
    while (i < s.length && !bad) {
      const ch = s[i]
      if (closer && ch === closer) {
        end()
        i++
        return
      }
      if (ch === ')' || ch === '}') return fail('an unbalanced bracket')
      if (ch === '\n' || ch === '\r' || ch === ';') {
        end()
        atCommand = true
        isPiped = false
        i++
      } else if (/\s/.test(ch) || ch === ',') i++
      else if (ch === '<' && s[i + 1] === '#') {
        const e = s.indexOf('#>', i + 2)
        i = e < 0 ? s.length : e + 2
      } else if (ch === '#' && (i === 0 || /[\s;|(){}]/.test(s[i - 1]))) {
        while (i < s.length && s[i] !== '\n') i++
      } else if (ch === '|') {
        end()
        atCommand = true
        isPiped = s[i + 1] !== '|'
        i += s[i + 1] === '|' ? 2 : 1
      } else if (ch === '&') {
        end()
        atCommand = true
        if (s[i + 1] === '&') {
          isPiped = false
          i += 2
          continue
        }
        // The call operator: the next word must be a plain command name
        i++
        while (s[i] === ' ' || s[i] === '\t') i++
        if (!/[A-Za-z_.\\/]/.test(s[i] || '')) return fail('& on a name the command builds')
      } else if (ch === '>' || (/[1-6*]/.test(ch) && s[i + 1] === '>')) {
        // A redirection: 2>&1 joins streams, anything else writes a file
        if (ch !== '>') i++
        while (s[i] === '>') i++
        if (s[i] === '&' && /[1-6]/.test(s[i + 1] || '')) i += 2
        else {
          writes = true
          redirects = true
        }
      } else if (ch === '(' || ch === '{') {
        i++
        statements(ch === '(' ? ')' : '}')
        atCommand = cur === null
      } else if (ch === '@' && (s[i + 1] === '(' || s[i + 1] === '{')) {
        i += 2
        statements(s[i - 1] === '(' ? ')' : '}')
        atCommand = cur === null
      } else if (ch === '@' && (s[i + 1] === "'" || s[i + 1] === '"')) {
        hereString()
        atCommand = false
      } else if (ch === "'" || ch === '"') {
        quoted()
        atCommand = false
      } else if (ch === '$') {
        if (s[i + 1] === '(') {
          i += 2
          statements(')')
        } else variable()
        if (cur === null) atCommand = false
      } else if (ch === '[') {
        return fail('a type literal')
      } else if (ch === '=' || ((ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '%') && s[i + 1] === '=' && cur === null)) {
        // An assignment: what follows is a new pipeline
        while (s[i] !== '=') i++
        i++
        atCommand = true
      } else if (ch === '.' && atCommand && /\s/.test(s[i + 1] || '')) {
        return fail('a dot-source')
      } else {
        const word = bareword()
        if (bad) return
        if (word === '') {
          // Nothing PowerShell reads as a word: refuse rather than guess
          return fail('a character it cannot read')
        }
        if (atCommand) {
          const name = commandName(word.replace(/["']/g, ''))
          if (KEYWORDS.has(name)) continue
          cur = { name, args: [], isPiped }
          atCommand = false
        } else if (cur) cur.args.push(word.replace(/^["']|["']$/g, ''))
      }
    }
    if (closer && !bad) fail('an unclosed bracket')
    end()
  }

  statements(null)
  for (const c of commands) if (WRITERS.has(c.name)) writes = true
  return { commands, writes, bad, redirects }
}

/** Whether a PowerShell command may receive real values: see the top of this file. */
export function psRestoreSafe(command) {
  const src = String(command)
  if (SMART.test(src)) return false
  const flat = psFlat(src)
  if (FORBIDDEN.test(flat) || UNC.test(flat)) return false
  const { commands, writes, bad, redirects } = psCommands(src)
  if (bad || redirects) return false
  for (const c of commands) {
    // A real value may be written to a .env file only, as the file guard allows
    if (WRITERS.has(c.name) && !isEnvTarget(c.args)) return false
    if (INTERPRETERS.has(c.name)) {
      if (c.isPiped || writes) return false
      if (c.args.some((a) => INLINE_CODE.test(a))) return false
      if (!c.args.some((a) => !a.startsWith('-') && SCRIPT_FILE.test(a))) return false
    } else if (!LOCAL_COMMANDS.has(c.name)) return false
  }
  return true
}

// The file a writer writes: its -Path (or -LiteralPath, -FilePath, -Destination)
// value, else its first plain argument; every one must be a .env file
const ENV_TARGET = /(?:^|[\\/])\.env(?:\.(?!(?:example|sample|template|dist)$)[\w.-]+)?$/
function isEnvTarget(args) {
  const targets = []
  for (let k = 0; k < args.length; k++) {
    if (/^-(?:path|literalpath|filepath|destination|pspath)$/i.test(args[k])) targets.push(args[++k] ?? '')
  }
  if (targets.length === 0) {
    const first = args.find((a) => !a.startsWith('-'))
    if (first !== undefined) targets.push(first)
  }
  return targets.length > 0 && targets.every((t) => ENV_TARGET.test(t))
}

// A restored value goes into PowerShell as source text: only characters that
// mean nothing there, in or out of quotes
export const psValueSafe = (value) => /^[A-Za-z0-9_\-./+=:]+$/.test(value)

// ------------------------------------------------------------ 2. git

const GIT = /(?:^|[^\w.-])git(?:\.exe)?(?![\w-])/i
// Ways to run something the guard can't read in the words: a commit or push
// word beside one of these may run git
const INDIRECT = /(?<![\w-])(?:iex|invoke-expression|invoke-command|icm|start-process|saps|start|start-job|start-threadjob|cmd|bash|sh|wsl|pwsh|powershell|scriptblock|invoke-item|ii)(?:\.exe)?(?![\w-])|::|(?:^|[\s;|({=])[&.]\s*[$("'{]/i
// Hidden code: what runs is built from text no word here shows
const OPAQUE = /(?<![\w-])(?:iex|invoke-expression|invoke-command|icm|start-job|start-threadjob|frombase64string|scriptblock)(?![\w-])|\[\s*(?:system\.)?convert\s*\]/i
const ENCODED = /(?<![\w-])(?:pwsh|powershell)(?:\.exe)?["']?\s[^;|\n]*?\s-(?:e|ec|en|enc|enco|encod|encode|encoded|encodedc\w*)(?=\s)/i
const GH_PUSH = /(?<![\w-])gh(?:\.exe)?["']?\s+repo\s+create\b[^;|\n]*--push\b/i
const LOCATION = /(?:^|[\s;|&({'"])(cd|chdir|sl|set-location|push-location|pushd|pop-location|popd)(?=[\s;|)'"]|$)(?:[ \t]+(?:-(?:Path|LiteralPath)[ \t]+)?("[^"]*"|'[^']*'|[^\s;|&()'"]+))?/gi
const GIT_OPTIONS = /git(?:\.exe)?["']?((?:\s+(?:-C\s+(?:"[^"]*"|'[^']*'|[^\s;|&()]+)|-c\s+\S+|--(?!git-dir|work-tree)[\w-]+(?:=\S+)?|-[pP]))*)/gi
const WORKDIR = /--git-dir|--work-tree|\bGIT_DIR\b|\bGIT_WORK_TREE\b|-WorkingDirectory\b|(?<![\w-])-wd\b|CurrentDirectory/i
const ENV_NAME = /(?:^|[\s'"\\/=,(:])(\.env(?:\.[\w.-]+)?)(?![\w-])/g

// A literal folder: quoted with nothing that expands, or a bare word of path characters
function literalDir(raw) {
  const t = raw.replace(/^'(.*)'$|^"(.*)"$/, (m, a, b) => a ?? b)
  if (raw.startsWith('"') && /[$`]/.test(t)) return null
  if (!raw.startsWith("'") && !raw.startsWith('"') && /[$`@(){}]/.test(t)) return null
  if (t === '' || t.startsWith('-') || t.startsWith('~') || t === '+') return null
  return t
}
const isAbsolute = (p) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')
const join = (dir, p) => (!dir || isAbsolute(p) ? p : `${dir.replace(/[\\/]$/, '')}/${p}`)

/**
 * What a PowerShell command does with git. Answers { encoded, envNames,
 * commit, push, stages, realGit, dirs, unresolved }: `dirs` the folders a
 * commit or push may run in ('' the session's), `unresolved` the text of one
 * it can't tell.
 */
export function psGitPlan(command, isEnvFile, commitTakesTree) {
  const flat = psFlat(command)
  const plan = { encoded: ENCODED.test(flat), envNames: [], commit: false, push: false, stages: false, realGit: false, dirs: [''], unresolved: null }
  const git = GIT.test(flat)
  const indirect = INDIRECT.test(flat)
  const opaque = OPAQUE.test(flat)
  const can = git || indirect
  if (can && /(?<![\w-])(?:add|stage)(?![\w-])/i.test(flat)) {
    plan.envNames = [...new Set([...flat.matchAll(ENV_NAME)].map((m) => m[1]).filter(isEnvFile))]
  }
  plan.commit = opaque || (can && /(?<![\w-])commit(?![\w])/i.test(flat))
  plan.push = opaque || (can && /(?<![\w-])push(?![\w-])/i.test(flat)) || GH_PUSH.test(flat)
  if (!plan.commit && !plan.push) return plan
  plan.realGit = git && /(?<![\w-])(?:commit|push)(?![\w-])/i.test(flat)
  plan.stages =
    opaque ||
    (plan.commit &&
      (/(?<![\w-])(?:add|stage)(?![\w-])/i.test(flat) ||
        [...flat.matchAll(/(?<![\w-])commit(?![\w-])([^;|\n]*)/gi)].some((m) => commitTakesTree(m[1]))))

  const workdir = flat.match(WORKDIR)
  if (workdir) {
    plan.unresolved = workdir[0]
    return plan
  }
  // Where the command moves to: one literal move at the very start is where git
  // runs; any other move may or may not have run, so both places count
  const moves = [...flat.matchAll(LOCATION)]
  let bases = ['']
  for (const [n, m] of moves.entries()) {
    const name = m[1].toLowerCase()
    const target = m[2] === undefined ? null : literalDir(m[2])
    if (name === 'popd' || name === 'pop-location' || target === null) {
      plan.unresolved = m[0].trim()
      return plan
    }
    const isLead = n === 0 && moves.length === 1 && flat.slice(0, m.index + m[0].length).trimStart().toLowerCase().startsWith(m[1].toLowerCase())
    bases = isLead ? [target] : [...new Set([...bases, ...bases.map((b) => join(b, target))])]
  }
  // git -C <dir>: relative to wherever the command is by then
  const viaC = []
  for (const m of flat.matchAll(GIT_OPTIONS)) {
    for (const c of m[1].matchAll(/-C\s+("[^"]*"|'[^']*'|[^\s;|&()]+)/g)) {
      const dir = literalDir(c[1])
      if (dir === null) {
        plan.unresolved = `-C ${c[1]}`
        return plan
      }
      viaC.push(dir)
    }
  }
  plan.dirs = viaC.length ? [...new Set(viaC.flatMap((d) => bases.map((b) => join(b, d))))] : bases
  if (plan.dirs.length > 16) plan.unresolved = 'too many possible folders'
  return plan
}
