// Changed for claude-mods (2026-12-06): new file. Measuring a PowerShell delete or write with
// PowerShell itself, so it works on Windows, where there may be no bash: the same answers the bash
// scripts in measure-files.ts and measure-write.ts give, in the same lines.
//
// The script goes in as -EncodedCommand (no quoting for Windows to get wrong) and the paths as JSON
// in an environment variable, never as source, so nothing in a path runs. A literal path is tried
// before a wildcard one, so a file named `a[1].txt` is found. Any failure throws, and measure.ts
// turns a throw into "could not measure it": the command is held, never waved through.

import { REBUILDABLE, filesReport, isUnresolved, parseScan, size } from './measure-files'
import { emptyReport, lines, nothingReport, plural, LIST_MAX } from './report'
import type { Item, Report, Run } from './report'
import type { Risk } from './classify'
import { words } from './words'

const TIMEOUT_MS = 20000

// Paths, as given, in $env:BR_PATHS (a JSON array). `~` is the home folder, as PowerShell reads it.
const READ_PATHS = `
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$parsed = ConvertFrom-Json -InputObject $env:BR_PATHS
$list = @($parsed | ForEach-Object { $_ })
function Expand-Home([string]$p) { if ($p -eq '~' -or $p.StartsWith('~/') -or $p.StartsWith('~\\')) { return $HOME + $p.Substring(1) }; return $p }
function Find-Items([string]$p) {
  $q = Expand-Home $p
  $hit = @(Get-Item -LiteralPath $q -Force -ErrorAction SilentlyContinue)
  if ($hit.Count -eq 0) { $hit = @(Get-Item -Path $q -Force -ErrorAction SilentlyContinue) }
  return $hit
}
function Test-Git([string[]]$argv) { $global:LASTEXITCODE = 1; try { $null = & git @argv 2>$null } catch { $global:LASTEXITCODE = 1 }; return $LASTEXITCODE -eq 0 }
`

// Prints `H files found tracked`, `T bytes`, then the biggest folders (G) and their biggest files (F), as FILES_SCRIPT does.
export const FILES_SCRIPT = `${READ_PATHS}
$here = (Get-Location).ProviderPath.TrimEnd('\\')
$found = New-Object System.Collections.ArrayList
foreach ($p in $list) { foreach ($h in (Find-Items ([string]$p))) { [void]$found.Add($h) } }
if ($found.Count -eq 0) { 'H 0 0 0'; exit 0 }
$files = New-Object System.Collections.ArrayList
foreach ($f in $found) {
  if ($f.PSIsContainer) { foreach ($c in @(Get-ChildItem -LiteralPath $f.FullName -Recurse -Force -File -ErrorAction SilentlyContinue)) { [void]$files.Add($c) } }
  else { [void]$files.Add($f) }
}
$tracked = 0
if (Test-Git @('rev-parse', '--is-inside-work-tree')) {
  $global:LASTEXITCODE = 0
  $tracked = @(& git ls-files -- @($found | ForEach-Object { $_.FullName }) 2>$null).Count
}
"H $($files.Count) $($found.Count) $tracked"
function Rel([string]$d) {
  if ($d -ieq $here) { return './' }
  if ($d.StartsWith($here + '\\', [StringComparison]::OrdinalIgnoreCase)) { return './' + ($d.Substring($here.Length + 1) -replace '\\\\', '/') }
  return ($d -replace '\\\\', '/')
}
$total = [int64]0
foreach ($f in $files) { $total += [int64]$f.Length }
"T\`t$total"
$groups = @($files | Group-Object { $_.DirectoryName } | ForEach-Object { [pscustomobject]@{ Dir = $_.Name; Size = [int64](($_.Group | Measure-Object -Property Length -Sum).Sum); Files = $_.Group } } | Sort-Object -Property Size -Descending | Select-Object -First 8)
foreach ($g in $groups) {
  $d = Rel $g.Dir
  "G\`t$($g.Size)\`t$d\`t$(@($g.Files).Count)"
  foreach ($f in @($g.Files | Sort-Object -Property Length -Descending | Select-Object -First 30)) { "F\`t$([int64]$f.Length)\`t$d\`t$($f.Name)" }
}
`

// Per existing non-empty file: `P\tbytes\tstate\tpath`, state clean (git has it unchanged), ignored or other.
export const WRITE_SCRIPT = `${READ_PATHS}
foreach ($p in $list) {
  # Changed in review round 1: a wildcard (*.md) is measured on every file it matches, as Find-Items reads it.
  $hits = @(Find-Items ([string]$p))
  foreach ($it in $hits) {
    if ($null -eq $it -or $it.PSIsContainer -or $it.Length -eq 0) { continue }
    $q = $it.FullName
    $shown = if ($hits.Count -eq 1 -and -not ([string]$p).Contains('*') -and -not ([string]$p).Contains('?')) { [string]$p } else { $q }
    $state = 'other'
    if (Test-Git @('ls-files', '--error-unmatch', '--', $q)) { if (Test-Git @('diff', '--quiet', 'HEAD', '--', $q)) { $state = 'clean' } }
    elseif (Test-Git @('check-ignore', '-q', '--', $q)) { $state = 'ignored' }
    "P\`t$($it.Length)\`t$state\`t$shown"
  }
}
`

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Base64 of UTF-16LE, as -EncodedCommand reads a script. */
export function encodeCommand(script: string): string {
  const bytes: number[] = []
  for (let i = 0; i < script.length; i += 1) {
    const code = script.charCodeAt(i)
    bytes.push(code & 0xff, code >> 8)
  }
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]]
    const n = (a << 16) | (b << 8) | c
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (i + 1 < bytes.length ? B64[(n >> 6) & 63]! : '=') + (i + 2 < bytes.length ? B64[n & 63]! : '=')
  }

  return out
}

export type PsRun = { run: Run; exe: string }

async function runScript(ps: PsRun, script: string, paths: string[], cwd: string): Promise<string> {
  const argv = [ps.exe, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeCommand(script)]
  const ran = await ps.run(argv, { cwd, timeoutMs: TIMEOUT_MS, env: { BR_PATHS: JSON.stringify(paths) } })
  // A scan that failed (no PowerShell, a timeout) knows nothing: never read that as "nothing to delete".
  if (ran.exitCode !== 0) throw new Error(`the PowerShell scan exited ${ran.exitCode}`)

  return ran.stdout.replace(/\r/g, '')
}

/** The files scan for paths `git clean` would remove, by PowerShell. */
export const psFilesScan = (ps: PsRun) => (paths: string[], cwd: string): Promise<string> => runScript(ps, FILES_SCRIPT, paths, cwd)

/** Every target is build output git ignores: the next build or install makes it again. */
async function isRebuildable(run: Run, targets: string[], cwd: string): Promise<boolean> {
  const isNamed = (path: string) => !/[*?[]/.test(path) && path.split(/[\\/]/).some(part => REBUILDABLE.has(part))
  if (!targets.every(isNamed)) return false
  const ignored = await run(['git', 'check-ignore', '--', ...targets], { cwd, timeoutMs: TIMEOUT_MS })
  const listed = new Set(lines(ignored.stdout.replace(/\r/g, '')))

  return ignored.exitCode === 0 && targets.every(path => listed.has(path))
}

export async function measureRmPs(ps: PsRun, risk: Extract<Risk, { kind: 'rm' }>, cwd: string): Promise<Report> {
  const targets = risk.targets.join(' ')
  if (risk.targets.length === 0) return emptyReport('files', `${risk.label} with no paths`, words().notes.noPaths)
  const unknown = risk.targets.filter(isUnresolved)
  if (unknown.length > 0) return emptyReport('files', `${risk.label} ${targets} (paths decided at run time)`, words().notes.decidedAtRun(unknown.join(' ')))
  if (await isRebuildable(ps.run, risk.targets, cwd)) return nothingReport('files', `delete only git-ignored build output: ${targets}`)
  const scan = parseScan(await runScript(ps, FILES_SCRIPT, risk.targets, cwd))
  if (!scan.found) return nothingReport('files', `delete nothing: no file matches ${targets}`)
  if (!scan.files) return nothingReport('files', `delete ${plural(scan.found, 'empty path', 'empty paths')}`)

  return filesReport(scan, `delete ${plural(scan.files, 'file', 'files')} (about ${size(scan.bytes)})`, null)
}

const isThrowaway = (path: string, state: string): boolean =>
  state === 'ignored' && (path.endsWith('.log') || path.split(/[\\/]/).some(part => REBUILDABLE.has(part)))

export async function measureWritePs(ps: PsRun, risk: Extract<Risk, { kind: 'overwrite' }>, cwd: string): Promise<Report> {
  // As measure-write.ts: a path only known at run time ($file, $(…)) is not measured and runs.
  const paths = risk.paths.filter(path => !isUnresolved(path))
  if (paths.length === 0) return nothingReport('overwrites', `${risk.label}: writes only paths named at run time`)
  const lost: Item[] = []
  for (const line of lines(await runScript(ps, WRITE_SCRIPT, paths, cwd))) {
    const [tag, bytes = '0', state = 'other', ...rest] = line.split('\t')
    const path = rest.join('\t')
    if (tag !== 'P' || state === 'clean' || isThrowaway(path, state)) continue
    lost.push({ name: path, tag: state === 'ignored' ? 'ignored' : '', meta: words().size(Number(bytes) || 0), weight: Number(bytes) || 0 })
  }
  if (lost.length === 0) return nothingReport('overwrites', `${risk.label}: overwrites nothing git can't bring back`)
  const bytes = lost.reduce((sum, item) => sum + item.weight, 0)
  const summary = `overwrite ${plural(lost.length, 'file', 'files')} git can't bring back: ${lost.map(item => item.name).slice(0, LIST_MAX).join(', ')}`

  return { ...emptyReport('overwrites', summary, null), count: lost.length, bytes, items: lost.slice(0, LIST_MAX), more: Math.max(0, lost.length - LIST_MAX) }
}
