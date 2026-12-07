// Secret Vault's content scan: whether a text that is about to land in a file,
// or in a commit, holds a key. Ported from secret-guard's detector (MIT, Faik
// Emre Partal; see LICENSE) and rewritten for this mod: a finding carries a
// label and a line, and its value only for the move to .env. No message, log
// or answer ever shows a value, not even its first characters.
//
// The commit and push scan lives here too: it reads what git would take (the
// staged diff, the work tree when the command stages, every commit no remote
// has yet) and runs the same detector on the added lines.

import type { EngineInterface } from 'claude-code'

import { knownSecretsIn } from './detect.ts'

export type Hit = {
  kind: string
  label: string
  value: string
  envName: string
  line: number
  isMovable: boolean
  where?: string
}

type Rule = {
  label: string
  pattern: RegExp
  envName: string
  group?: number
  isReal?: (value: string) => boolean
  isMovable?: boolean
}

type GitResult = { exitCode: number; stderr?: string; stdout?: string; isStdoutTruncated?: boolean }
type ToolInput = Record<string, unknown> & { tool?: string }

const ENTROPY_MIN = 3.5
const GENERIC_MIN = 12
const GENERIC_LONG = 24
const SCAN_MAX_CHARS = 2_000_000

const isMixed = (v: string): boolean => /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v)
const isMixedCase = (v: string): boolean => /[A-Z]/.test(v) && /[a-z]/.test(v)

// Vendor shapes. A finding names the env var it would move to.
const RULES: Rule[] = [
  { label: 'Anthropic API key', pattern: /sk-ant-[A-Za-z0-9_-]{20,}/g, envName: 'ANTHROPIC_API_KEY' },
  { label: 'sk- API key', pattern: /\bsk-(?!ant-)[A-Za-z0-9_-]{20,}/g, envName: 'OPENAI_API_KEY', isReal: isMixed },
  { label: 'Stripe live key', pattern: /\b(?:sk|rk)_live_[0-9a-zA-Z]{16,}/g, envName: 'STRIPE_SECRET_KEY' },
  { label: 'Stripe test key', pattern: /\b(?:sk|rk)_test_[0-9a-zA-Z]{16,}/g, envName: 'STRIPE_SECRET_KEY' },
  { label: 'AWS access key id', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, envName: 'AWS_ACCESS_KEY_ID' },
  { label: 'AWS secret key', pattern: /aws_?secret_?access_?key["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})/gi, envName: 'AWS_SECRET_ACCESS_KEY', group: 1 },
  { label: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/g, envName: 'GITHUB_TOKEN' },
  { label: 'GitLab token', pattern: /\bglpat-[0-9A-Za-z_-]{20,}/g, envName: 'GITLAB_TOKEN' },
  { label: 'Slack token', pattern: /\bxox[abposr]-[0-9A-Za-z-]{20,}/g, envName: 'SLACK_TOKEN', isReal: isMixed },
  { label: 'Slack webhook URL', pattern: /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9_/-]{20,}/g, envName: 'SLACK_WEBHOOK_URL' },
  { label: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}/g, envName: 'GOOGLE_API_KEY' },
  { label: 'Hugging Face token', pattern: /\bhf_[A-Za-z0-9]{30,}/g, envName: 'HF_TOKEN', isReal: isMixedCase },
  { label: 'SendGrid API key', pattern: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, envName: 'SENDGRID_API_KEY' },
  { label: 'Supabase secret key', pattern: /\bsb_secret_[A-Za-z0-9_-]{20,}/g, envName: 'SUPABASE_SECRET_KEY' },
  {
    label: 'database URL with a password',
    pattern: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:@/'"`]+:[^\s@/'"`]+@[^\s'"`]+/g,
    envName: 'DATABASE_URL',
    isReal: (url: string) => isRealPassword(url),
  },
  { label: 'bearer token', pattern: /\bBearer\s+([A-Za-z0-9._~+/-]{16,}=*)/g, envName: 'API_TOKEN', group: 1, isReal: (v: string) => isRandomLooking(v) },
  { label: 'private key', pattern: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/g, envName: 'PRIVATE_KEY', isMovable: false },
]

const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g
// password:, token: and secret: count bare; KEY, AUTH, CREDENTIALS and _PASS need a prefix (key= is not a secret).
const GENERIC = /\b((?:[A-Za-z_][A-Za-z0-9_]*)?(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD)|[A-Za-z_][A-Za-z0-9_]*(?:KEY|AUTH|CREDENTIALS?|_PASS))\b["']?\s*[:=]\s*(["'`]?)([^\s"'`;,()[\]{}]{12,})\2/gi
const PLACEHOLDER = /\[REDACTED-|process\.env|os\.environ|getenv|\$\{|<|>|your|xxx|example|changeme|placeholder|dummy|redacted|\*\*\*/i
const MEMBER_ACCESS = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/
const DOTTED_NAME = /^[A-Za-z][A-Za-z0-9]*(?:[-.][A-Za-z][A-Za-z0-9]*)+$/
const FILE_PATH = /^(?:(?:~|\.{1,2})?\/[\w.@-]+(?:\/[\w.@-]+)*\/?|[\w.@-]+(?:\/[\w.@-]+)+\.[A-Za-z][A-Za-z0-9]{0,4})$/
const HEX = /^[0-9a-f]+$/i
const GIT_SHA = /^[0-9a-f]{40}$/
const HASH_NAME = /CACHE|HASH|SHA|DIGEST|ETAG|CHECKSUM|COMMIT|REVISION|INTEGRITY/i
const SECRET_NAME = /SECRET|PASSWORD|PASSWD|PWD|PRIVATE|API|AUTH|ACCESS|SESSION|GITHUB|GH_/i
const DEFAULT_PASSWORDS = /^(?:password|pass|postgres|root|secret|admin|test|mysql|redis|guest)$/i
const TEST_PATH = /(^|[\\/])(tests?|__tests__|fixtures?|__mocks__)[\\/]|\.(test|spec)\.[cm]?[jt]sx?$/
// Test files hold fake values on purpose: only real key shapes count there, and
// a key-shaped value that says it is fake (sk-test-..., ghp_fake...) is a fixture.
const LENIENT_IN_TESTS = new Set(['generic', 'private key'])
const FAKE_VALUE = /test|fake|dummy|mock|sample|example|fixture/i

export const isTestPath = (path: unknown): boolean => TEST_PATH.test(String(path || ''))

function entropy(text: string): number {
  const counts = new Map<string, number>()
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let bits = 0
  for (const n of counts.values()) bits -= (n / text.length) * Math.log2(n / text.length)
  return bits
}

function lineAt(text: string, index: number): number {
  let line = 1
  for (let at = 0; at < index; at++) if (text.charCodeAt(at) === 10) line++
  return line
}

function isRandomLooking(v: string): boolean {
  if (v.length < GENERIC_MIN || PLACEHOLDER.test(v) || MEMBER_ACCESS.test(v) || DOTTED_NAME.test(v) || FILE_PATH.test(v)) return false
  return entropy(v) >= ENTROPY_MIN && (/\d/.test(v) || v.length >= GENERIC_LONG)
}

function isHashLike(name: string, v: string): boolean {
  return HEX.test(v) && (HASH_NAME.test(name) || (GIT_SHA.test(v) && !SECRET_NAME.test(name)))
}

function isRealPassword(url: string): boolean {
  const [, user = '', password = ''] = /:\/\/([^:]+):([^@]+)@/.exec(url) ?? []
  return password !== user && !password.startsWith('$') && !PLACEHOLDER.test(password) && !DEFAULT_PASSWORDS.test(password)
}

function envNameOf(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()
}

// base64url to text by hand: the hooks run with no atob or Buffer
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
function decodeBase64Url(text: string): string {
  let buffer = 0
  let bits = 0
  let out = ''
  for (const ch of text.replace(/=+$/, '')) {
    const v = B64URL.indexOf(ch === '+' ? '-' : ch === '/' ? '_' : ch)
    if (v < 0) return ''
    buffer = ((buffer << 6) | v) & 0xffffff
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out += String.fromCharCode((buffer >> bits) & 255)
    }
  }
  return out
}
const isServiceRoleJwt = (token: string): boolean => /"role"\s*:\s*"service_role"/.test(decodeBase64Url(token.split('.')[1] ?? ''))

/**
 * The keys in `text`, a file's new content or a diff's added lines.
 * Each: { label, line, value, envName, isMovable, kind }. `value` is only for the move to .env.
 */
export function findSecrets(text: unknown, path = ''): Hit[] {
  const scanned = String(text ?? '')
  // Never cut short: a key past the cap would pass unseen. Refused instead.
  if (scanned.length > SCAN_MAX_CHARS) {
    throw new Unreadable(`${path || 'the text'} is too large to scan (${scanned.length} characters; the scan reads up to ${SCAN_MAX_CHARS})`)
  }
  const found: Hit[] = []
  for (const rule of RULES) {
    for (const m of scanned.matchAll(rule.pattern)) {
      const value = m[rule.group ?? 0] ?? ''
      if (value === '' || rule.isReal?.(value) === false) continue
      found.push({ kind: rule.label, label: rule.label, value, envName: rule.envName, line: lineAt(scanned, m.index ?? 0), isMovable: rule.isMovable !== false })
    }
  }
  for (const m of scanned.matchAll(JWT)) {
    if (!isServiceRoleJwt(m[0]!)) continue
    found.push({ kind: 'supabase', label: 'Supabase service_role key', value: m[0]!, envName: 'SUPABASE_SERVICE_ROLE_KEY', line: lineAt(scanned, m.index ?? 0), isMovable: true })
  }
  const specific = new Set(found.map((f) => f.value))
  for (const m of scanned.matchAll(GENERIC)) {
    const name = m[1] ?? ''
    const value = m[3] ?? ''
    if ([...specific].some((k) => k.includes(value) || value.includes(k)) || !isRandomLooking(value) || isHashLike(name, value)) continue
    found.push({ kind: 'generic', label: `${name} value`, value, envName: envNameOf(name), line: lineAt(scanned, m.index ?? 0), isMovable: true })
  }
  const isTest = isTestPath(path)
  const seen = new Set<string>()
  const out = found.filter((f) => {
    if (isTest && (LENIENT_IN_TESTS.has(f.kind) || FAKE_VALUE.test(f.value))) return false
    if (seen.has(f.value)) return false
    seen.add(f.value)
    return true
  })
  // A value this session already holds as a secret (a key from .env, a pasted
  // key, a restored placeholder) counts wherever it lands, test file or not.
  for (const { value, at } of knownSecretsIn(scanned)) {
    if (seen.has(value) || out.some((f) => f.value.includes(value) || value.includes(f.value))) continue
    seen.add(value)
    out.push({ kind: 'known', label: 'key this session holds as a secret', value, envName: 'SECRET_VALUE', line: lineAt(scanned, at), isMovable: true })
  }
  return out
}

// One finding for a message: its label and where it sits, never its value
export const describe = (hits: Hit[], max = 3): string => {
  const parts = hits.slice(0, max).map((h) => `${h.label}${h.where ? ` (${h.where})` : h.line ? ` (line ${h.line})` : ''}`)
  return parts.join(', ') + (hits.length > max ? ` and ${hits.length - max} more` : '')
}

// ------------------------------------------------------------ the file tools

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
export const isFileTool = (tool: unknown): boolean => FILE_TOOLS.has(tool)
export const pathOf = (e: ToolInput): string | null => {
  const p = e.file_path ?? e.notebook_path
  return typeof p === 'string' && p !== '' ? p : null
}
// What the call would put on disk: only what it adds, never what it replaces
export function fileText(e: ToolInput): string {
  if (e.tool === 'Write') return String(e.content ?? '')
  if (e.tool === 'Edit') return String(e.new_string ?? '')
  if (e.tool === 'NotebookEdit') return String(e.new_source ?? '')
  return (Array.isArray(e.edits) ? (e.edits as ({ new_string?: unknown } | null)[]) : []).map((x) => String(x?.new_string ?? '')).join('\n')
}

// ------------------------------------------------------- the git side

// The added lines of a unified diff (-U0), by file, with their line numbers
export type AddedLines = { lines: string[]; numbers: number[] }

export function addedByFile(diff: unknown): Map<string, AddedLines> {
  const files = new Map<string, AddedLines>()
  let current = ''
  let line = 0
  for (const raw of String(diff).split('\n')) {
    const header = /^\+\+\+ (?:b\/)?(.*)$/.exec(raw)
    if (header) {
      current = header[1] === '/dev/null' ? '' : (header[1] ?? '').replace(/^"|"$/g, '')
      continue
    }
    if (raw.startsWith('--- ') || raw.startsWith('diff --git')) continue
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (hunk) {
      line = Number(hunk[1] ?? 0)
      continue
    }
    if (raw.startsWith('+') && current !== '') {
      if (!files.has(current)) files.set(current, { lines: [], numbers: [] })
      const f = files.get(current)!
      f.lines.push(raw.slice(1))
      f.numbers.push(line)
      line++
    }
  }
  return files
}

function hitsInDiff(diff: string, into: Hit[]): void {
  for (const [path, f] of addedByFile(diff)) {
    for (const hit of findSecrets(f.lines.join('\n'), path)) {
      into.push({ ...hit, where: `${path}:${f.numbers[hit.line - 1] ?? '?'}` })
    }
  }
}

// git's own messages, untranslated, so "not a repository" can be told apart
const ENGLISH = { LC_ALL: 'C', LANGUAGE: 'C' }
const NOT_A_REPO = /^fatal: not a git repository\b/m
export const isNotARepo = (r: GitResult): boolean => r.exitCode === 128 && NOT_A_REPO.test(String(r.stderr || ''))
const UNTRACKED_MAX = 300
const UNPUSHED_MAX = 1000

// Where each push in a command goes, from its own arguments: a remote's name,
// DEFAULT (git push with no remote: its push remote, asked of git), or null
// for one that can't be told (a URL, a variable, quotes, --repo, gh repo
// create): null is scanned as a new remote, everything reachable.
export const DEFAULT_REMOTE = 'DEFAULT'
const PUSH_VALUED = /^(?:-o|--push-option|--receive-pack|--exec|--repo)$/
export function pushTargets(argTexts: string[]): (string | null)[] {
  const out: (string | null)[] = []
  for (const text of argTexts) {
    const words = String(text || '')
      .replace(/(?:^|\s)\d?>>?&?\d?\S*/g, ' ')
      .match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) || []
    let target: string | null = DEFAULT_REMOTE
    for (let k = 0; k < words.length; k++) {
      const w = words[k]!
      if (/^--repo(?:=|$)/.test(w)) {
        target = null
        break
      }
      if (PUSH_VALUED.test(w)) k++
      else if (w === '--') {
        target = words[k + 1] === undefined ? DEFAULT_REMOTE : /^[\w.-]+$/.test(words[k + 1]!) ? words[k + 1]! : null
        break
      } else if (!w.startsWith('-')) {
        target = /^[\w.-]+$/.test(w) ? w : null
        break
      }
    }
    out.push(target)
  }
  return out
}

// A git answer the scan can't use. `notRepo` only for "not a git repository".
class Unreadable extends Error {
  notRepo: boolean
  isUnreadable: boolean
  constructor(message: string, notRepo = false) {
    super(message)
    this.notRepo = notRepo
    this.isUnreadable = true
  }
}

/**
 * Scans what a commit or push in `dir` ('' = the session's directory) would
 * take. `what`: { commit, stages, push: push targets (see pushTargets) }. Answers { hits, envFiles } or throws
 * Unreadable (with .notRepo when git says the folder is in no repository).
 * Every git answer that failed or came back cut short is a throw, never a pass.
 */
export async function scanRepo(
  $: EngineInterface,
  dir: string,
  what: { commit?: boolean; stages?: boolean; push?: (string | null)[] },
  isEnvFile: (path: string) => boolean,
): Promise<{ hits: Hit[]; envFiles: string[] }> {
  const git = async (args: string[], env: Record<string, string> = {}): Promise<string> => {
    const r = (await $.process.run(['git', ...(dir ? ['-C', dir] : []), ...args], { env: { ...ENGLISH, ...env }, timeoutMs: 60_000 })) as GitResult
    if (r.exitCode !== 0) {
      const said = String(r.stderr || '').trim().split('\n')[0]
      throw new Unreadable(`git ${args.find((a) => !a.startsWith('-')) ?? ''} failed${said ? ` (git: ${said})` : ''}`, isNotARepo(r))
    }
    if (r.isStdoutTruncated) throw new Unreadable(`git ${args.find((a) => !a.startsWith('-')) ?? ''} printed more than the scan can read`)
    return String(r.stdout ?? '')
  }
  const hits: Hit[] = []
  const envFiles: string[] = []
  const DIFF = ['-c', 'diff.relative=false', '-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv']
  if (what.commit) {
    envFiles.push(...(await git(['-c', 'diff.relative=false', 'diff', '--cached', '--name-only', '-z'])).split('\0').filter(isEnvFile))
    hitsInDiff(await git([...DIFF, '--cached']), hits)
    if (what.stages) {
      // The same command stages (git add ... && git commit, or commit -a): what
      // it could stage counts too, the work tree's changes and every untracked file
      envFiles.push(...(await git(['-c', 'diff.relative=false', 'diff', '--name-only', '-z'])).split('\0').filter(isEnvFile))
      hitsInDiff(await git(DIFF), hits)
      const others = (await git(['ls-files', '-z', '--full-name', '--others', '--exclude-standard', '--', ':/'], { GIT_LITERAL_PATHSPECS: '0' })).split('\0').filter(Boolean)
      envFiles.push(...others.filter(isEnvFile))
      if (others.length > UNTRACKED_MAX) throw new Unreadable(`there are ${others.length} untracked files, more than the scan reads (${UNTRACKED_MAX})`)
      const top = (await git(['rev-parse', '--show-toplevel'])).trim()
      for (const name of others.filter((n) => !isEnvFile(n))) {
        let text: unknown
        try {
          text = await $.fs.read(`${top}/${name}`)
        } catch {
          throw new Unreadable(`could not read the untracked file ${name}`)
        }
        for (const hit of findSecrets(String(text ?? ''), name)) hits.push({ ...hit, where: `${name}:${hit.line}` })
      }
    }
  }
  // A push sends what its target remote lacks, not what no remote has: a key
  // already on a private origin still goes out with git push public. A remote
  // with no tracking refs, or one that can't be told, gets everything reachable.
  const ranges = new Map<string, string[]>()
  for (const target of what.push || []) {
    let remote: string | null = target
    if (remote === DEFAULT_REMOTE) {
      const r = (await $.process.run(['git', ...(dir ? ['-C', dir] : []), 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{push}'], { env: ENGLISH, timeoutMs: 60_000 })) as GitResult
      const ref = r.exitCode === 0 && !r.isStdoutTruncated ? String(r.stdout ?? '').trim() : ''
      remote = /^[\w.-]+\/\S+$/.test(ref) ? ref.split('/')[0]! : null
    }
    const tracking = remote ? (await git(['for-each-ref', '--count=1', '--format=%(refname)', `refs/remotes/${remote}/`])).trim() !== '' : false
    const range = tracking ? ['--branches', '--tags', '--not', `--remotes=${remote}`] : ['--branches', '--tags']
    ranges.set(range.join(' '), range)
  }
  for (const range of ranges.values()) {
    const count = Number((await git(['rev-list', '--count', ...range])).trim())
    if (!Number.isFinite(count)) throw new Unreadable('could not count the commits this push would send')
    if (count > UNPUSHED_MAX) throw new Unreadable(`this push would send ${count} commits, more than the scan reads (${UNPUSHED_MAX})`)
    if (count > 0) {
      envFiles.push(...(await git(['-c', 'core.quotePath=false', 'log', '--name-only', '--format=', ...range])).split('\n').filter(isEnvFile))
      hitsInDiff(await git(['-c', 'core.quotePath=false', 'log', '-p', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--format=', ...range]), hits)
    }
  }
  return { hits, envFiles: [...new Set(envFiles)] }
}
