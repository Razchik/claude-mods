// A stand-in for Claude Code under the mod, for this repo's tests: the processes it runs answered
// from a table (the PowerShell scans by script, git by its argv), the files it reads, the surfaces
// drawing the chat, and every tool call that went through.

import { mock } from 'claude-code/testing'
import type { MockClock } from 'claude-code/testing'

import { FILES_SCRIPT, WRITE_SCRIPT, encodeCommand } from '../hooks/measure-ps'

export type Run = { argv: string[]; cwd?: string; env?: Record<string, string> }

export type World = {
  cwd: string
  env: Record<string, string>
  // Files `$.fs.exists` and `$.fs.read` find, by path with forward slashes.
  files: Record<string, string>
  folders: string[]
  surfaces: string[]
  // Answers by key: `ps-files`, `ps-write`, `bash-files`, `bash-writes`, or the argv joined.
  answers: Record<string, string>
  // Keys whose process exits 1; `throw:<key>` keys whose run rejects.
  failing: string[]
  // True: a bare `bash` is not on the PATH, so running it rejects (any other bash path starts).
  isBashOffPath: boolean
  // What `where.exe git` prints (exit 1 when empty).
  gitAt: string
  runs: Run[]
  ran: unknown[]
  beneath: unknown
  clock: MockClock | null
}

export const SURFACES = ['terminal', 'desktop'] as const

export function world(over: Partial<World> = {}): World {
  return {
    cwd: 'C:\\Users\\me\\My Work\\app',
    env: { OS: 'Windows_NT', USERPROFILE: 'C:\\Users\\me' },
    files: {},
    folders: [],
    surfaces: ['desktop'],
    answers: {},
    failing: [],
    isBashOffPath: false,
    gitAt: '',
    runs: [],
    ran: [],
    beneath: { type: 'Text', children: ['another mod'] },
    clock: null,
    ...over,
  }
}

const FILES_KEY = encodeCommand(FILES_SCRIPT)
const WRITE_KEY = encodeCommand(WRITE_SCRIPT)

const isBash = (exe: string | undefined): boolean => /(^|[\\/])bash(\.exe)?$/i.test(exe ?? '')

export function keyOf(argv: string[]): string {
  if (/powershell|pwsh/i.test(argv[0] ?? '') && argv[6] === FILES_KEY) return 'ps-files'
  if (/powershell|pwsh/i.test(argv[0] ?? '') && argv[6] === WRITE_KEY) return 'ps-write'
  if (isBash(argv[0]) && argv[2]?.includes('compgen')) return 'bash-files'
  if (isBash(argv[0]) && argv[2]?.includes('ls-files --error-unmatch')) return 'bash-writes'

  return argv.join(' ')
}

const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const slash = (path: string): string => path.replace(/\\/g, '/')

export function stub(on: any, w: World): void {
  w.clock = mock.clock(on, { now: Date.parse('2026-12-06T12:00:00Z') })
  on('session.start', () => ({ cwd: w.cwd }))
  on('session.cwd', () => {
    if (w.cwd === '') throw new Error('no session folder')

    return { value: w.cwd }
  })
  on('session.root', () => ({ value: w.cwd }))
  on('session.id', () => ({ value: 'chat-a' }))
  on('session.surfaces', () => ({ value: w.surfaces }))
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  on('config.list', () => ({ value: [{ key: 'theme', label: 'Theme', kind: 'enum', value: 'dark' }] }))
  on('env.get', (_: any, e: any) => ({ value: w.env[e.name] }))
  on('fs.exists', (_: any, e: any) => ({ value: slash(e.path) in w.files || w.folders.includes(slash(e.path)) }))
  on('fs.read', (_: any, e: any) => {
    if (!(slash(e.path) in w.files)) throw new Error(`ENOENT: ${e.path}`)

    return { value: w.files[slash(e.path)] }
  })
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.delete', () => ({ value: undefined }))
  on('state.set', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.render', () => w.beneath)
  on('process.run', async (_: any, e: any) => {
    const key = keyOf(e.argv)
    w.runs.push({ argv: e.argv, cwd: e.init?.cwd, env: e.init?.env })
    if (e.argv[0] === 'sleep' || e.argv[0] === 'ping') {
      await w.clock?.sleep(e.argv[0] === 'ping' ? 1000 : Number(e.argv[1]) * 1000)

      return ok('')
    }
    if (w.isBashOffPath && e.argv[0] === 'bash') throw new Error('could not start bash')
    if (e.argv[0] === 'where.exe') return ok(w.gitAt, w.gitAt === '' ? 1 : 0)
    if (w.failing.includes(`throw:${key}`)) throw new Error(`${e.argv[0]}: not found`)
    if (w.failing.includes(key)) return ok('', 1)

    return ok(w.answers[key] ?? '')
  })
  on('tool.call', (_: any, e: any) => {
    if (e.tool === 'AskUserQuestion') throw new Error('dismissed')
    w.ran.push(e)

    return { result: 'ran' }
  })
}

export async function start($: any, surface = 'desktop'): Promise<void> {
  await $.session.start({ surface, isInteractive: true, cwd: 'C:\\Users\\me\\My Work\\app' })
}

/** Lets the hold loop run: each sleep it started resolves as the mocked clock passes it. */
export async function pass(w: World, ms = 1000): Promise<void> {
  await w.clock?.advance(ms)
}

export async function mountBand($: any, surface: string, columns = 110) {
  return await $.ui.mount({
    plugin: 'command-guard', component: 'AbovePrompt', requestId: `band-${columns}`, surface,
    viewport: { columns: columns + 10, rows: 40 },
    props: { hasSurvey: false, isWorking: true, maxRows: 20, bodyColumns: columns, scroll: { top: 0, bodyRows: 20, rows: 20 }, view: {} },
  })
}

// What the PowerShell files scan prints for `build`: 3 files, 6 KB, none tracked.
export const BUILD_SCAN = ['H 3 1 0', 'T\t6144', 'G\t6144\t./build\t3', 'F\t4096\t./build\tapp.js', 'F\t1024\t./build\tindex.html', 'F\t1024\t./build\trobots.txt'].join('\r\n')
// What the PowerShell write scan prints for notes.txt: 120 bytes git can't bring back.
export const NOTES_WRITE = 'P\t120\tother\tnotes.txt\r\n'
export const RESET_STATUS = ' M src/app.ts\n'
export const RESET_NUMSTAT = '4\t2\tsrc/app.ts\n'
