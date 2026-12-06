// Changed for claude-mods (2026-12-06): new file. What counts as risky in a PowerShell line, as
// classify.ts does for Bash, so a command run through PowerShell is held the same as its Bash form.
//
// Held: Remove-Item and its aliases (rm, del, ri, rd, rmdir, erase) with -Recurse or -Force; a write
// over a file (Set-Content, Add-Content, Clear-Content, Out-File, Tee-Object, New-Item -Force,
// Copy-Item and Move-Item onto a file, `>` and `>>`); git's risky commands (`git`, `git.exe`, `& git`);
// Remove-ItemProperty, Format-Volume and the other disk and registry wipes; and the same tools the
// Bash side holds (docker, terraform, kubectl, a database client …). It follows Set-Location, cd,
// Push-Location and Pop-Location, and reads the line inside `cmd /c`, `powershell -Command`,
// `pwsh -c`, `bash -c` and `Invoke-Expression`. A line it can't read (`-EncodedCommand`) is held.
// Review round 2: `& { … }` script blocks are read for what they run, not held as a command built at run time;
// ForEach-Object with a member name is held; git --output is a write over the file it names.
// Review round 1: a pipe into Remove-Item is held whatever its switches; a registry or other non-file target is
// held unmeasured; `& $cmd`, `& (…)` and splatting (`@p`) are held; robocopy /mir and /purge, .NET deletes and
// writes, Start-Process (cmd, powershell, bash, wsl) and `wsl <cmd>` are read.
// Every risk it finds is marked `shell: 'powershell'`, so it is measured with PowerShell, not bash.

import { classifyGit } from './classify-git'
import { classifyTool } from './classify-tools'
import { classifyAll, classifyMigrate } from './classify'
import type { Risk } from './classify'
import { BLOCK, SUBEXPR, isBlocksOnly, isHarmlessTarget, isOn, items, parseParams, plain, psName, psSegments, valueOf } from './pslex'
import type { ParamSpec, PsSegment, PsWord } from './pslex'
import { tokenize } from './shell'

type Context = { dir: string | null; pushed: (string | null)[]; depth: number; found: Risk[] }

const MAX_DEPTH = 4

const REMOVE = new Set(['remove-item', 'rm', 'del', 'ri', 'rd', 'rmdir', 'erase'])
const SET_CONTENT = new Set(['set-content', 'sc', 'add-content', 'ac'])
const CLEAR_CONTENT = new Set(['clear-content', 'clc'])
const OUT_FILE = new Set(['out-file'])
const TEE = new Set(['tee-object', 'tee'])
const NEW_ITEM = new Set(['new-item', 'ni'])
const COPY = new Set(['copy-item', 'copy', 'cp', 'cpi'])
const MOVE = new Set(['move-item', 'move', 'mv', 'mi'])
const LOCATION = new Set(['set-location', 'sl', 'cd', 'chdir'])
const PUSH = new Set(['push-location', 'pushd'])
const POP = new Set(['pop-location', 'popd'])
const INVOKE = new Set(['invoke-expression', 'iex'])
const POWERSHELLS = new Set(['powershell', 'pwsh'])
const BASHES = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh'])
// Wipes nothing can measure first: a registry value, a whole disk or volume, the recycle bin.
const WIPES = new Set(['remove-itemproperty', 'rp', 'clear-itemproperty', 'clp', 'format-volume', 'clear-disk', 'initialize-disk', 'remove-partition', 'clear-recyclebin', 'remove-psdrive', 'rdr', 'format'])
// Names that are PowerShell's own here, never the Unix tool classify-tools.ts knows by that name.
const OWN_NAMES = new Set([...REMOVE, ...SET_CONTENT, ...CLEAR_CONTENT, ...OUT_FILE, ...TEE, ...NEW_ITEM, ...COPY, ...MOVE, 'find'])

const PATHS = ['path', 'literalpath']
const PATH_ALIASES = { lp: 'literalpath', pspath: 'literalpath' }
const REMOVE_SPEC: ParamSpec = { valued: [...PATHS, 'filter', 'include', 'exclude', 'credential', 'stream'], switches: ['recurse', 'force'], aliases: PATH_ALIASES }
const CONTENT_SPEC: ParamSpec = { valued: [...PATHS, 'value', 'encoding', 'filter', 'include', 'exclude', 'credential', 'stream', 'delimiter'], switches: ['force', 'passthru', 'nonewline', 'asbytestream', 'notransaction'], aliases: PATH_ALIASES }
const CLEAR_SPEC: ParamSpec = { valued: [...PATHS, 'filter', 'include', 'exclude', 'credential', 'stream'], switches: ['force'], aliases: PATH_ALIASES }
const OUT_SPEC: ParamSpec = { valued: ['filepath', 'literalpath', 'encoding', 'width', 'inputobject'], switches: ['append', 'force', 'noclobber', 'nonewline'], aliases: { path: 'filepath', lp: 'literalpath', pspath: 'literalpath' } }
const TEE_SPEC: ParamSpec = { valued: ['filepath', 'literalpath', 'variable', 'inputobject', 'encoding'], switches: ['append'], aliases: { path: 'filepath', lp: 'literalpath', pspath: 'literalpath' } }
const NEW_SPEC: ParamSpec = { valued: ['path', 'name', 'itemtype', 'value', 'credential'], switches: ['force'], aliases: { type: 'itemtype' } }
const COPY_SPEC: ParamSpec = { valued: [...PATHS, 'destination', 'filter', 'include', 'exclude', 'credential', 'fromsession', 'tosession'], switches: ['recurse', 'force', 'container', 'passthru'], aliases: PATH_ALIASES }
const LOCATION_SPEC: ParamSpec = { valued: [...PATHS, 'stackname'], switches: ['passthru'], aliases: PATH_ALIASES }
const SHELL_SPEC: ParamSpec = {
  valued: ['command', 'encodedcommand', 'file', 'executionpolicy', 'inputformat', 'outputformat', 'windowstyle', 'configurationname', 'workingdirectory', 'version', 'psconsolefile', 'settingsfile'],
  switches: ['noprofile', 'nologo', 'noninteractive', 'noexit', 'mta', 'sta', 'interactive', 'login'],
  aliases: { c: 'command', e: 'encodedcommand', ec: 'encodedcommand', enc: 'encodedcommand', f: 'file', ep: 'executionpolicy', ex: 'executionpolicy', nop: 'noprofile', wd: 'workingdirectory', w: 'windowstyle' },
}

const ps = (risk: Risk): Risk => ({ ...risk, shell: 'powershell' })
const isAbsolute = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path) || /^[\\/]/.test(path) || /^~(?:[\\/]|$)/.test(path) || /^[A-Za-z]+:(?![\\/])/.test(path)
const baseName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path

/** A folder a later `cd arg` moves to, given the folder so far (null = the session folder). */
export function psJoin(dir: string | null, arg: string | undefined): string {
  if (arg === undefined || arg === '') return '~'
  if (isAbsolute(arg) || dir === null) return arg

  return `${dir.replace(/[\\/]+$/, '')}/${arg}`
}

/** The paths a parameter set names: -Path and -LiteralPath (each may list several), else the first positional. */
function pathsOf(words: readonly PsWord[], spec: ParamSpec, names: readonly string[]): string[] {
  const parsed = parseParams(words, spec)
  const named = names.flatMap(name => items(valueOf(parsed, name) ?? ''))

  return named.length > 0 ? named : items(parsed.positional[0] ?? '')
}

function flagsOf(words: readonly PsWord[]): string {
  return words.filter(word => word.isParam).map(word => word.text).join(' ')
}

function remove(name: string, args: readonly PsWord[], segment: PsSegment, ctx: Context): Risk | null {
  const parsed = parseParams(args, REMOVE_SPEC)
  if (isOn(parsed, 'whatif')) return null
  // `rm -rf`, `rm -f`: Windows PowerShell refuses them, but in PowerShell 7 on macOS or Linux `rm` is the real
  // rm, so the Unix flags count too (-f alone is ambiguous between -Filter and -Force, and held).
  const isUnixFlag = args.some(word => word.isParam && /^-(?:[rR]f?|f[rR]?|f)$/.test(word.text))
  const targets = [...PATHS.flatMap(param => items(valueOf(parsed, param) ?? '')), ...parsed.positional.flatMap(items)]
  const label = `${name} ${flagsOf(args)}`.trim()
  // `Get-ChildItem … | Remove-Item`: what it removes comes down the pipe, so it is held whatever its switches.
  if (targets.length === 0 && segment.isPiped) return { kind: 'rm', label, targets, dir: ctx.dir, isFromInput: true }
  if (!isOn(parsed, 'recurse') && !isOn(parsed, 'force') && !isUnixFlag) return null

  return { kind: 'rm', label, targets, dir: ctx.dir }
}

// A path in a provider other than the file system (`HKCU:\…`, `Env:\X`, `Cert:\…`, `Registry::…`): a drive
// name longer than one letter. Nothing here can measure what it holds.
const isProviderPath = (path: string): boolean => /^[A-Za-z][\w.-]+::?/.test(path)

/** The risk itself, or an unmeasured wipe when it reaches outside the file system. */
function withinFiles(risk: Risk | null, name: string, args: readonly PsWord[], ctx: Context): Risk | null {
  if (risk === null) return null
  const paths = risk.kind === 'rm' ? risk.targets : risk.kind === 'overwrite' ? risk.paths : []
  if (!paths.some(isProviderPath)) return risk

  return { kind: 'tool', tool: 'powershell', label: [name, ...args.map(word => plain(word.text))].join(' ').slice(0, 120), args: [], dir: ctx.dir }
}

const overwrite = (label: string, paths: string[], ctx: Context): Risk | null =>
  paths.length === 0 ? null : { kind: 'overwrite', label: `${label} ${paths.join(' ')}`.trim(), paths, dir: ctx.dir }

/** Copy-Item or Move-Item: the file it lands on, or the one of the same name inside the folder. */
function copyOrMove(name: string, args: readonly PsWord[], ctx: Context): Risk | null {
  const parsed = parseParams(args, COPY_SPEC)
  if (isOn(parsed, 'whatif')) return null
  const named = PATHS.flatMap(param => items(valueOf(parsed, param) ?? ''))
  const sources = named.length > 0 ? named : items(parsed.positional[0] ?? '')
  const destination = valueOf(parsed, 'destination') ?? parsed.positional[named.length > 0 ? 0 : 1] ?? '.'
  if (sources.length === 0) return null
  const target = plain(destination)
  const inside = sources.map(source => (target === '.' ? baseName(source) : `${target.replace(/[\\/]+$/, '')}/${baseName(source)}`))

  return overwrite(name, target === '.' ? inside : [target, ...inside], ctx)
}

function writes(name: string, args: readonly PsWord[], ctx: Context): Risk | null {
  if (SET_CONTENT.has(name) || CLEAR_CONTENT.has(name)) {
    const spec = SET_CONTENT.has(name) ? CONTENT_SPEC : CLEAR_SPEC
    if (isOn(parseParams(args, spec), 'whatif')) return null

    return overwrite(name, pathsOf(args, spec, PATHS), ctx)
  }
  if (OUT_FILE.has(name)) {
    const parsed = parseParams(args, OUT_SPEC)
    if (isOn(parsed, 'noclobber') || isOn(parsed, 'whatif')) return null

    return overwrite(name, pathsOf(args, OUT_SPEC, ['filepath', 'literalpath']), ctx)
  }
  if (TEE.has(name)) {
    const parsed = parseParams(args, TEE_SPEC)
    if (valueOf(parsed, 'variable') !== undefined) return null

    return overwrite(name, pathsOf(args, TEE_SPEC, ['filepath', 'literalpath']), ctx)
  }
  if (NEW_ITEM.has(name)) {
    // New-Item -Force over a file empties it (or sets it to -Value); without -Force it refuses.
    const parsed = parseParams(args, NEW_SPEC)
    const type = (valueOf(parsed, 'itemtype') ?? 'file').toLowerCase()
    if (!isOn(parsed, 'force') || isOn(parsed, 'whatif') || !'file'.startsWith(type)) return null
    const leaf = valueOf(parsed, 'name')
    const paths = items(valueOf(parsed, 'path') ?? parsed.positional[0] ?? (leaf === undefined ? '' : '.'))

    return overwrite(name, leaf === undefined ? paths : paths.map(path => (path === '.' ? leaf : `${path.replace(/[\\/]+$/, '')}/${leaf}`)), ctx)
  }

  return null
}

/** Moves the folder for what follows on the line; true when the command was one that does. */
function moveFolder(name: string, args: readonly PsWord[], ctx: Context): boolean {
  if (POP.has(name)) {
    ctx.dir = ctx.pushed.length > 0 ? (ctx.pushed.pop() ?? null) : '-'

    return true
  }
  if (!LOCATION.has(name) && !PUSH.has(name)) return false
  const parsed = parseParams(args, LOCATION_SPEC)
  const where = valueOf(parsed, 'literalpath') ?? valueOf(parsed, 'path') ?? parsed.positional[0]
  if (PUSH.has(name)) ctx.pushed.push(ctx.dir)
  ctx.dir = where === '-' || where === '+' ? '-' : psJoin(ctx.dir, where === undefined ? undefined : plain(where))

  return true
}

/** The line `powershell -Command …`, `pwsh -c …` or `-File` runs; `encoded` when it can't be read. */
export function shellLine(args: readonly string[]): { line: string } | 'encoded' | null {
  const words: PsWord[] = args.map(text => ({ text, isParam: /^[-/][A-Za-z]/.test(text) }))
    .map(word => (word.text.startsWith('/') ? { text: `-${word.text.slice(1)}`, isParam: true } : word))
  const at = words.findIndex(word => word.isParam && /^-(?:e|ec|en|enc|enco|encod|encode|encoded|encodedc\w*)(?::|$)/i.test(word.text))
  if (at !== -1) return 'encoded'
  const command = words.findIndex(word => word.isParam && /^-c(?:o|om|omm|omma|omman|ommand)?(?::|$)/i.test(word.text))
  if (command !== -1) return { line: args.slice(command + 1).join(' ') }
  // `powershell "Remove-Item …"`: with no -File, the words after the options are the command.
  const parsed = parseParams(words, SHELL_SPEC)
  if (valueOf(parsed, 'file') !== undefined || parsed.positional.length === 0) return null

  return { line: parsed.positional.join(' ') }
}

const unreadable = (label: string, ctx: Context): Risk => ({ kind: 'tool', tool: 'powershell', label, args: [], dir: ctx.dir })

// Options of wsl.exe before the command it runs: the ones that take a value, and the ones that end the options.
const WSL_VALUED = new Set(['-d', '--distribution', '-u', '--user', '--cd'])
const WSL_RUN = new Set(['-e', '--exec', '--'])
// .NET calls that delete, move or write a file, and an object's own Delete(): only known as they run.
const DOTNET = /\[(?:System\.)?IO\.(?:File|Directory|FileInfo|DirectoryInfo)\]::(?:Delete|Move|Replace|Write\w*|AppendAll\w*)\b|\.Delete\s*\(/i
// A splatted argument (`Remove-Item @p`): what it passes is only known as it runs.
const SPLAT = /^@[A-Za-z_]\w*$/

/** The line a shell started by name runs: cmd /c, powershell -Command, bash -c, wsl. True when `name` is one. */
function nestedShell(name: string, shown: string, texts: string[], ctx: Context): boolean {
  if (POWERSHELLS.has(name)) {
    const inner = shellLine(texts)
    if (inner === 'encoded') ctx.found.push(ps(unreadable(`${shown} -EncodedCommand`, ctx)))
    else if (inner !== null) ctx.found.push(...classifyPowerShell(inner.line, ctx.dir, ctx.depth + 1))

    return true
  }
  if (name === 'cmd') {
    const at = texts.findIndex(text => /^\/[ck]$/i.test(text))
    if (at !== -1) ctx.found.push(...classifyCmd(texts.slice(at + 1).join(' '), ctx.dir, ctx.depth + 1))

    return true
  }
  if (BASHES.has(name)) {
    const at = texts.findIndex(text => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(text))
    // Bash reads its own line: its risks are measured as Bash's.
    if (at !== -1 && ctx.depth < MAX_DEPTH) ctx.found.push(...classifyAll(texts[at + 1] ?? ''))

    return true
  }
  if (name === 'wsl') {
    let at = 0
    while (at < texts.length && (texts[at] ?? '').startsWith('-') && !WSL_RUN.has(texts[at] ?? '')) at += WSL_VALUED.has(texts[at] ?? '') ? 2 : 1
    if (WSL_RUN.has(texts[at] ?? '')) at += 1
    // What wsl runs is a Linux command line: read as Bash's.
    if (at < texts.length && ctx.depth < MAX_DEPTH) ctx.found.push(...classifyAll(texts.slice(at).join(' ')))

    return true
  }

  return false
}

const START_SPEC: ParamSpec = { valued: ['filepath', 'argumentlist', 'workingdirectory', 'verb', 'windowstyle', 'credential', 'redirectstandardinput', 'redirectstandardoutput', 'redirectstandarderror'], switches: ['wait', 'passthru', 'nonewwindow', 'loaduserprofile', 'usenewenvironment'], aliases: { args: 'argumentlist', path: 'filepath', lup: 'loaduserprofile', nnw: 'nonewwindow' } }

/** Start-Process cmd/powershell/pwsh/bash/wsl -ArgumentList …: the line that shell runs. */
function startProcess(args: readonly PsWord[], ctx: Context): void {
  const parsed = parseParams(args, START_SPEC)
  const file = valueOf(parsed, 'filepath') ?? parsed.positional[0] ?? ''
  const list = valueOf(parsed, 'argumentlist') ?? parsed.positional[valueOf(parsed, 'filepath') === undefined ? 1 : 0] ?? ''
  // Each item of the list is one or more words, as the process will read them.
  const texts = items(list).flatMap(item => tokenize(item))
  nestedShell(psName(file), plain(file), texts, ctx)
}

/** The file `--output=x` or `--output x` names on a git command line, or null. */
function gitOutput(texts: string[]): string | null {
  const at = texts.findIndex(text => text === '--output' || text.startsWith('--output='))
  if (at === -1) return null
  const word = texts[at] ?? ''

  return word.startsWith('--output=') ? word.slice('--output='.length) : (texts[at + 1] ?? null)
}

/** One command's words: risks go into `ctx.found`. */
function classifySegment(segment: PsSegment, ctx: Context): void {
  for (const target of segment.redirects) {
    const write = withinFiles({ kind: 'overwrite', label: `> ${target}`, paths: [target], dir: ctx.dir }, '>', [{ text: target, isParam: false }], ctx)
    if (!isHarmlessTarget(target) && write !== null) ctx.found.push(ps(write))
  }
  const [first, ...args] = segment.words
  if (first === undefined) return
  // `& $cmd …`, `& ('Remove' + '-Item') …`, `. $script`: the command itself is only known as it runs.
  // A script block (`& { … }`) is not one: its own commands are read where they stand (pslex.ts BLOCK).
  if (segment.isInvoked === true && first.text !== BLOCK && (first.text.includes(SUBEXPR) || first.text.startsWith('$'))) {
    ctx.found.push(ps(unreadable(`& ${[first.text, ...args.map(word => plain(word.text))].join(' ')}`.slice(0, 120), ctx)))

    return
  }
  if (first.text === SUBEXPR || first.text === BLOCK) return
  const name = psName(first.text)
  const texts = args.map(word => plain(word.text))
  if (moveFolder(name, args, ctx)) return
  const isGuarded = REMOVE.has(name) || COPY.has(name) || MOVE.has(name) || OWN_NAMES.has(name) || name === 'git'
  if (isGuarded && name !== 'find' && args.some(word => !word.isParam && SPLAT.test(word.text))) {
    ctx.found.push(ps(unreadable(`${first.text} ${texts.join(' ')}`.slice(0, 120), ctx)))

    return
  }
  const found = REMOVE.has(name) ? remove(name, args, segment, ctx) : COPY.has(name) || MOVE.has(name) ? copyOrMove(name, args, ctx) : writes(name, args, ctx)
  const own = withinFiles(found, first.text, args, ctx)
  if (own !== null) {
    ctx.found.push(ps(own))

    return
  }
  if (OWN_NAMES.has(name)) return
  if (WIPES.has(name) || (name === 'robocopy' && texts.some(text => /^\/(?:mir|purge)$/i.test(text)))) {
    ctx.found.push(ps({ kind: 'tool', tool: 'powershell', label: [first.text, ...texts].join(' ').slice(0, 120), args: [], dir: ctx.dir }))

    return
  }
  if (INVOKE.has(name)) {
    const parsed = parseParams(args, { valued: ['command'], switches: [] })
    const line = valueOf(parsed, 'command') ?? parsed.positional.join(' ')
    // `Invoke-Expression $text`: what runs is only known as it runs.
    if (line.includes('$')) ctx.found.push(ps(unreadable(`${first.text} ${plain(line)}`.slice(0, 120), ctx)))
    else ctx.found.push(...classifyPowerShell(plain(line), ctx.dir, ctx.depth + 1))

    return
  }
  if (name === 'start-process' || name === 'saps' || name === 'start') {
    startProcess(args, ctx)

    return
  }
  if (nestedShell(name, first.text, texts, ctx)) return
  // ForEach-Object with a member name (`% Delete`, `-MemberName MoveTo`) calls a method on each item: it may delete,
  // move or write, and what is only known as it runs. With script blocks, the blocks' commands are read on their own.
  if ((name === 'foreach-object' || name === '%') && !isBlocksOnly(args)) {
    ctx.found.push(ps(unreadable(`${first.text} ${texts.join(' ')}`.slice(0, 120), ctx)))

    return
  }
  // `git log --output=x`, `git diff --output x`: a write over the file it names, measured as any other.
  const output = name === 'git' ? gitOutput(texts) : null
  if (output !== null) {
    ctx.found.push(ps({ kind: 'overwrite', label: `git --output ${output}`, paths: [output], dir: ctx.dir }))

    return
  }
  const words = [name, ...texts]
  const risk = name === 'git' ? classifyGit(texts, ctx.dir) : (classifyTool(words, name, ctx.dir) ?? classifyMigrate(words, name, ctx.dir))
  if (risk !== null) ctx.found.push(ps(risk))
}

/** Every risky part of a PowerShell line, in the order it would run them. */
export function classifyPowerShell(command: string, startDir: string | null = null, depth = 0): Risk[] {
  const ctx: Context = { dir: startDir, pushed: [], depth, found: [] }
  if (depth > MAX_DEPTH) return ctx.found
  // A .NET delete, move or write (`[IO.File]::Delete(…)`, `$f.Delete()`) is read from the line as written.
  const dotnet = DOTNET.exec(command)
  if (dotnet !== null) ctx.found.push(ps(unreadable(dotnet[0], ctx)))
  for (const segment of psSegments(command)) classifySegment(segment, ctx)

  return ctx.found
}

// ---- cmd.exe, as `cmd /c "…"` runs it ----

/** Splits a cmd line at `&`, `&&`, `|` and `||` outside double quotes; `^` escapes the next character. */
function cmdParts(line: string): string[] {
  const parts: string[] = []
  let start = 0
  let isQuoted = false
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]
    if (c === '^') i += 1
    else if (c === '"') isQuoted = !isQuoted
    else if (!isQuoted && (c === '&' || c === '|' || c === '\n')) {
      parts.push(line.slice(start, i))
      if (line[i + 1] === c) i += 1
      start = i + 1
    }
  }
  parts.push(line.slice(start))

  return parts.map(part => part.trim()).filter(part => part !== '')
}

const isSwitch = (word: string, letters: string): boolean => new RegExp(`^/[${letters}]$`, 'i').test(word)

/** What `cmd /c` runs: `rd /s`, `del /s /q /f`, `copy` and `move` onto a file, `format`, git, `>`; and the shells it starts. */
export function classifyCmd(line: string, startDir: string | null = null, depth = 0): Risk[] {
  const ctx: Context = { dir: startDir, pushed: [], depth, found: [] }
  if (depth > MAX_DEPTH) return ctx.found
  // cmd strips one pair of quotes around the whole line.
  const unwrapped = /^"[^"]*"$/.test(line.trim()) ? line.trim().slice(1, -1) : line
  for (const part of cmdParts(unwrapped)) {
    const redirect = /(?:^|[^0-9&])\d?>>?\s*("[^"]*"|[^\s&|>]+)/g
    for (const match of part.matchAll(redirect)) {
      const target = (match[1] ?? '').replace(/^"|"$/g, '')
      if (target !== '' && !target.startsWith('&') && !isHarmlessTarget(target)) ctx.found.push(ps({ kind: 'overwrite', label: `> ${target}`, paths: [target], dir: ctx.dir }))
    }
    const words = tokenize(part.replace(/\d?>>?\s*("[^"]*"|[^\s&|>]+)/g, ' ').replace(/\^(.)/g, '$1'))
    const [first = '', ...args] = words
    const name = psName(first)
    const paths = args.filter(word => !word.startsWith('/'))
    if (name === 'cd' || name === 'chdir' || name === 'pushd') {
      if (name === 'pushd') ctx.pushed.push(ctx.dir)
      ctx.dir = psJoin(ctx.dir, paths.join(' ') || undefined)
    } else if (name === 'popd') {
      ctx.dir = ctx.pushed.length > 0 ? (ctx.pushed.pop() ?? null) : '-'
    } else if ((name === 'rd' || name === 'rmdir') && args.some(word => isSwitch(word, 's'))) {
      ctx.found.push(ps({ kind: 'rm', label: `${first} ${args.filter(word => word.startsWith('/')).join(' ')}`.trim(), targets: paths, dir: ctx.dir }))
    } else if ((name === 'del' || name === 'erase') && args.some(word => isSwitch(word, 'sqf'))) {
      ctx.found.push(ps({ kind: 'rm', label: `${first} ${args.filter(word => word.startsWith('/')).join(' ')}`.trim(), targets: paths, dir: ctx.dir }))
    } else if ((name === 'copy' || name === 'move' || name === 'xcopy') && paths.length >= 2) {
      const target = paths[paths.length - 1] ?? ''
      const sources = paths.slice(0, -1).flatMap(path => path.split('+'))
      ctx.found.push(ps({ kind: 'overwrite', label: `${first} ${paths.join(' ')}`, paths: [target, ...sources.map(source => `${target.replace(/[\\/]+$/, '')}/${baseName(source)}`)], dir: ctx.dir }))
    } else if (name === 'format' || (name === 'robocopy' && args.some(word => /^\/(?:mir|purge)$/i.test(word)))) {
      ctx.found.push(ps({ kind: 'tool', tool: 'powershell', label: part.slice(0, 120), args: [], dir: ctx.dir }))
    } else if (POWERSHELLS.has(name)) {
      const inner = shellLine(args)
      if (inner === 'encoded') ctx.found.push(ps(unreadable(`${first} -EncodedCommand`, ctx)))
      else if (inner !== null) ctx.found.push(...classifyPowerShell(inner.line, ctx.dir, ctx.depth + 1))
    } else if (name === 'cmd') {
      const at = args.findIndex(word => /^\/[ck]$/i.test(word))
      if (at !== -1) ctx.found.push(...classifyCmd(args.slice(at + 1).join(' '), ctx.dir, ctx.depth + 1))
    } else if (name === 'git') {
      const risk = classifyGit(args, ctx.dir)
      if (risk !== null) ctx.found.push(ps(risk))
    }
  }

  return ctx.found
}
