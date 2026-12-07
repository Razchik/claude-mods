// Added for claude-mods (2026-12-07): finds the bash the scans run in.
//
// On Windows, Claude Code runs Bash commands in Git Bash, but the folder holding bash.exe is rarely on the PATH
// the host gives a hook (git's own `cmd` folder is; `bin` and `usr\bin` are not, and System32\bash.exe is the WSL
// launcher, which reads paths differently). A bare `bash` then cannot start, every scan fails, and a plain
// `rm` or `> file` is held as "could not measure it". So: look for Git Bash where Git for Windows puts it, run
// the scans with that, and say plainly when there is none. Elsewhere `bash` is on the PATH and is used as is.

import type { EngineInterface } from 'claude-code'

import type { Run } from './report'

const GIT_BASH_ENV = 'CLAUDE_CODE_GIT_BASH_PATH'
// Under a Git for Windows folder: where it puts bash.exe (`bin` is the one on a normal install).
const BASH_BELOW_GIT = ['bin\\bash.exe', 'usr\\bin\\bash.exe']
// Where Git for Windows installs: for all users, 32-bit, or just this user.
const GIT_FOLDERS: [env: string, below: string][] = [
  ['ProgramFiles', 'Git'],
  ['ProgramW6432', 'Git'],
  ['ProgramFiles(x86)', 'Git'],
  ['LOCALAPPDATA', 'Programs\\Git'],
]
// `git.exe` sits in `cmd`, `bin` or `mingw64\bin` under the Git folder.
const GIT_EXE = /^(.*?)[\\/](?:cmd|bin|mingw64[\\/]bin|usr[\\/]bin)[\\/]git(?:\.exe)?$/i
const WHERE_TIMEOUT_MS = 3000

export const NO_BASH = 'no bash to run the scan with (on Windows it needs Git for Windows)'

const trimEnd = (path: string): string => path.replace(/[\\/]+$/, '')

/** Where bash.exe may be, most certain first, given the environment and where git.exe was found (or null). */
export function bashCandidates(env: Record<string, string | undefined>, gitExe: string | null): string[] {
  const roots: string[] = []
  const gitRoot = gitExe === null ? null : GIT_EXE.exec(gitExe.trim())?.[1]
  if (gitRoot) roots.push(gitRoot)
  for (const [name, below] of GIT_FOLDERS) {
    const base = env[name]
    if (base) roots.push(`${trimEnd(base)}\\${below}`)
  }
  const named = env[GIT_BASH_ENV] ? [env[GIT_BASH_ENV] as string] : []

  return [...new Set([...named, ...roots.flatMap(root => BASH_BELOW_GIT.map(rest => `${trimEnd(root)}\\${rest}`))])]
}

// One answer per session (`session.start` clears it): the search runs a process.
let found: Promise<string> | null = null

export function resetBash(): void {
  found = null
}

async function search($: EngineInterface): Promise<string> {
  if ((await $.env.get('OS').catch(() => undefined)) !== 'Windows_NT') return 'bash'
  // Literal names: the host lists the variables a module reads from its source.
  const env: Record<string, string | undefined> = {
    CLAUDE_CODE_GIT_BASH_PATH: await $.env.get('CLAUDE_CODE_GIT_BASH_PATH').catch(() => undefined),
    ProgramFiles: await $.env.get('ProgramFiles').catch(() => undefined),
    ProgramW6432: await $.env.get('ProgramW6432').catch(() => undefined),
    'ProgramFiles(x86)': await $.env.get('ProgramFiles(x86)').catch(() => undefined),
    LOCALAPPDATA: await $.env.get('LOCALAPPDATA').catch(() => undefined),
  }
  const where = await $.process.run(['where.exe', 'git'], { timeoutMs: WHERE_TIMEOUT_MS }).catch(() => null)
  const gitExe = where !== null && where.exitCode === 0 ? (where.stdout.split(/\r?\n/).find(line => line.trim() !== '') ?? null) : null
  for (const path of bashCandidates(env, gitExe)) if (await $.fs.exists(path).catch(() => false)) return path

  // Last, whatever the PATH holds: it may be a bash after all, and if not the scan says so.
  return 'bash'
}

function locateBash($: EngineInterface): Promise<string> {
  found ??= search($)

  return found
}

/** `$.process.run`, with a leading `bash` swapped for the one found; a bash that cannot start is named, not guessed at. */
export function bashRunner($: EngineInterface): Run {
  return async (argv, options) => {
    if (argv[0] !== 'bash') return $.process.run(argv, options)
    const bash = await locateBash($)
    try {
      return await $.process.run([bash, ...argv.slice(1)], options)
    } catch (cause) {
      // Remembered no longer: the next call looks again (Git may have been installed since).
      found = null
      throw new Error(bash === 'bash' ? NO_BASH : `${NO_BASH}: ${String(cause)}`)
    }
  }
}
