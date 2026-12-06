// A stand-in for Claude Code under checkpoint, for this repo's tests: git and the PowerShell file
// jobs answered from a table, every process and tool call logged in the order it happened.

import { mock } from 'claude-code/testing'

import { PS, encodeCommand } from '../hooks/files'

export type World = {
  cwd: string
  env: Record<string, string>
  files: Record<string, string>
  // Answers by key: a git subcommand (`write-tree`, `commit-tree` …), `ps:<job>`, or the argv joined.
  answers: Record<string, { stdout?: string; exitCode?: number }>
  failing: string[]
  // Files on the (pretend) disk, by full path with forward slashes, and the ones held open by another program.
  disk: string[]
  locked: string[]
  // Everything in order: `run:<key>` and `tool:<name>`, `toast:<text>`.
  log: string[]
  runs: { key: string; argv: string[]; init: any }[]
}

export const WIN_CWD = 'C:\\Users\\me\\My Work\\app'

export function world(over: Partial<World> = {}): World {
  return {
    cwd: WIN_CWD,
    env: { OS: 'Windows_NT', USERPROFILE: 'C:\\Users\\me', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
    files: {},
    answers: {
      '--version': { stdout: 'git version 2.47.0' },
      'rev-parse --show-toplevel': { stdout: 'C:/Users/me/My Work/app\nC:/Users/me/My Work/app/.git\n' },
      'rev-parse --verify': { stdout: 'head1\n' },
      'write-tree': { stdout: 'tree1\n' },
      'commit-tree': { stdout: 'commit1\n' },
      'for-each-ref': { stdout: '' },
    },
    failing: [],
    disk: [],
    locked: [],
    log: [],
    runs: [],
    ...over,
  }
}

const JOBS = Object.entries(PS).map(([job, script]) => [encodeCommand(script), job] as const)

export function keyOf(argv: readonly string[]): string {
  if (/powershell|pwsh/i.test(argv[0] ?? '')) return `ps:${JOBS.find(([code]) => code === argv[6])?.[1] ?? '?'}`
  if (argv[0] !== 'git') return argv.join(' ')
  const args = argv.slice(1).filter(arg => !arg.startsWith('--git-dir=') && !arg.startsWith('--work-tree='))
  if (args[0] === '--version') return '--version'
  if (args[0] === 'rev-parse') return `rev-parse ${args[1] ?? ''}`
  if (args[0] === '-c') return args[2] ?? ''
  if (args[0] === 'diff') return args.includes('--name-status') ? 'diff --name-status' : 'diff --numstat'

  return args[0] ?? ''
}

const slash = (path: string): string => path.replace(/\\/g, '/')

/** The data a PowerShell job got on stdin. */
export const jobData = (init: any): any => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(init?.stdin ?? ''), c => c.charCodeAt(0))))

/**
 * A PowerShell file job answered as Windows PowerShell answers that script (tests/windows-scripts.check.mjs runs the
 * real one): a locked file is exit 1; a missing path is exit 1 unless the script checks for it first, since PowerShell
 * exits 1 after any failed command, even one told to SilentlyContinue.
 */
function psJob(w: World, job: string, init: any): { exitCode: number; stdout: string } | null {
  const data = jobData(init)
  const paths: string[] = (data.paths ?? []).map(slash)
  if (job === 'remove') {
    if (paths.some(path => w.locked.includes(path))) return { exitCode: 1, stdout: '' }
    const isMissingFatal = !PS.remove.includes('Test-Path')
    const isMissing = paths.some(path => !w.disk.includes(path))
    w.disk = w.disk.filter(path => !paths.includes(path))

    return { exitCode: isMissingFatal && isMissing ? 1 : 0, stdout: '' }
  }
  if (job === 'exists') {
    const base = slash(data.cwd ?? '')
    const full = (path: string) => (/^[A-Za-z]:\//.test(path) ? path : `${base}/${path}`)

    return { exitCode: 0, stdout: paths.filter(path => w.disk.includes(full(path))).map(path => `${path}\n`).join('') }
  }

  return null
}

export function stub(on: any, w: World): void {
  mock.clock(on, { now: Date.parse('2026-12-06T12:00:00Z') })
  on('session.start', () => ({ cwd: w.cwd }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', () => ({}))
  on('session.cwd', () => ({ value: w.cwd }))
  on('session.id', () => ({ value: 'chat-a' }))
  on('env.get', (_: any, e: any) => ({ value: w.env[e.name] }))
  on('fs.exists', (_: any, e: any) => ({ value: slash(e.path) in w.files }))
  on('fs.read', (_: any, e: any) => {
    if (!(slash(e.path) in w.files)) throw new Error(`ENOENT: ${e.path}`)

    return { value: w.files[slash(e.path)] }
  })
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => {
    w.log.push(`toast:${e.text}`)

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('process.run', (_: any, e: any) => {
    const key = keyOf(e.argv)
    w.log.push(`run:${key}`)
    w.runs.push({ key, argv: e.argv, init: e.init })
    if (w.failing.includes(`throw:${key}`)) throw new Error(`${e.argv[0]}: not found`)
    const job = key.startsWith('ps:') && w.answers[key] === undefined ? psJob(w, key.slice(3), e.init) : null
    if (job !== null) return { value: { ...job, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const answer = w.answers[key] ?? {}

    return { value: { exitCode: w.failing.includes(key) ? 1 : (answer.exitCode ?? 0), stdout: answer.stdout ?? '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', (_: any, e: any) => {
    w.log.push(`tool:${e.tool}`)

    return { result: 'ran' }
  })
}

export async function start($: any, surface = 'desktop'): Promise<void> {
  await $.session.start({ surface, isInteractive: true, cwd: WIN_CWD })
}

export async function prompt($: any, text = 'tidy the notes'): Promise<void> {
  await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as never)
}

export const tool = ($: any, input: Record<string, unknown>) => $.tool.call(input) as Promise<any>

/** Where the turn's snapshot was saved in the log (update-ref), or -1. */
export const savedAt = (w: World): number => w.log.indexOf('run:update-ref')
