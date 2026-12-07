// Secret Vault's PowerShell side: does a PowerShell command commit, push or
// stage a .env, and in which folders? Each doubt counts against the command.
// A command that could run git through something the guard can't read
// (Invoke-Expression, a script block, Start-Process ...) is scanned as a
// commit and a push; one it can't read at all (-EncodedCommand) is refused.
//
// PowerShell never gets the real value behind a placeholder (detect.ts,
// redact.ts): its commands can't be read reliably enough to show a value
// stays on this machine, so there is no restore analysis here.

// ` before a newline joins two lines; ` before anything else is that character
export function psFlat(src: unknown): string {
  return String(src).replace(/`\r?\n/g, ' ').replace(/`(.)/g, '$1')
}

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
function literalDir(raw: string): string | null {
  const t = raw.replace(/^'(.*)'$|^"(.*)"$/, (_m: string, a?: string, b?: string) => a ?? b ?? '')
  if (raw.startsWith('"') && /[$`]/.test(t)) return null
  if (!raw.startsWith("'") && !raw.startsWith('"') && /[$`@(){}]/.test(t)) return null
  if (t === '' || t.startsWith('-') || t.startsWith('~') || t === '+') return null
  return t
}
const isAbsolute = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')
const join = (dir: string, p: string): string => (!dir || isAbsolute(p) ? p : `${dir.replace(/[\\/]$/, '')}/${p}`)

/**
 * What a PowerShell command does with git. Answers { encoded, envNames,
 * commit, push (push targets, empty for none), stages, realGit, dirs,
 * unresolved }: `dirs` the folders a
 * commit or push may run in ('' the session's), `unresolved` the text of one
 * it can't tell.
 */
export type PsPlan = {
  encoded: boolean
  envNames: string[]
  commit: boolean
  push: (string | null)[]
  stages: boolean
  realGit: boolean
  dirs: string[]
  unresolved: string | null
}

export function psGitPlan(
  command: string,
  isEnvFile: (path: string) => boolean,
  commitTakesTree: (args: string) => boolean,
  pushTargets: (argTexts: string[]) => (string | null)[] = () => [null],
): PsPlan {
  const flat = psFlat(command)
  const plan: PsPlan = { encoded: ENCODED.test(flat), envNames: [], commit: false, push: [], stages: false, realGit: false, dirs: [''], unresolved: null }
  const git = GIT.test(flat)
  const indirect = INDIRECT.test(flat)
  const opaque = OPAQUE.test(flat)
  const can = git || indirect
  if (can && /(?<![\w-])(?:add|stage)(?![\w-])/i.test(flat)) {
    plan.envNames = [...new Set([...flat.matchAll(ENV_NAME)].map((m) => m[1]!).filter(isEnvFile))]
  }
  plan.commit = opaque || (can && /(?<![\w-])commit(?![\w])/i.test(flat))
  // Each push's target remote (see pushTargets in content.ts); null, a new or
  // unknown remote, for hidden code and gh repo create --push
  plan.push = [
    ...(opaque || GH_PUSH.test(flat) ? [null] : []),
    ...(can ? pushTargets([...flat.matchAll(/(?<![\w-])push(?![\w-])([^;|\n]*)/gi)].map((m) => m[1])) : []),
  ]
  if (!plan.commit && plan.push.length === 0) return plan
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
    const name = m[1]!.toLowerCase()
    const target = m[2] === undefined ? null : literalDir(m[2])
    if (name === 'popd' || name === 'pop-location' || target === null) {
      plan.unresolved = m[0].trim()
      return plan
    }
    const isLead = n === 0 && moves.length === 1 && flat.slice(0, (m.index ?? 0) + m[0].length).trimStart().toLowerCase().startsWith(m[1]!.toLowerCase())
    bases = isLead ? [target] : [...new Set([...bases, ...bases.map((b) => join(b, target))])]
  }
  // git -C <dir>: relative to wherever the command is by then
  const viaC: string[] = []
  for (const m of flat.matchAll(GIT_OPTIONS)) {
    for (const c of (m[1] ?? '').matchAll(/-C\s+("[^"]*"|'[^']*'|[^\s;|&()]+)/g)) {
      const dir = literalDir(c[1]!)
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
