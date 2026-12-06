import { expect, test } from 'claude-code/testing'

import { makeConfig } from '../hooks/detect'
import { psGitPlan } from '../hooks/powershell'
import { commitTakesTree, isEnvFile } from '../hooks/commit-guard'

// Obviously fake keys, built at run time so no key-shaped string sits in the repo
const FAKE = 'sk_' + 'live_' + 'FAKEfake0000FAKEfake0000'
const FAKE_GH = 'ghp_' + 'FAKE0fake0FAKE0fake0FAKE0fake0FAKE0f'
const TAG = /\[REDACTED-SECRET-[0-9a-f]{8}\]/

type Answer = { deny?: string; result?: unknown }
type Git = { exitCode: number; stdout: string; stderr: string }
type Opts = {
  surfaces?: string[]
  answer?: string
  output?: (e: any) => string
  git?: (args: string[]) => Git
  files?: Record<string, string>
  surfacesThrow?: boolean
}

// Claude Code beneath the mod: a home of /home/me, a repo at /repo, a person who
// answers the question with `answer`, and git answering from `git`.
function host(on: any, o: Opts = {}) {
  const files: Record<string, string> = o.files ?? {}
  // The engine hands paths in the host's own form (C:\repo\x on Windows)
  const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  const ran: any[] = []
  const asked: string[] = []
  const gits: string[][] = []
  on('env.get', (_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/me' : e.name === 'OS' ? 'Linux' : undefined }))
  on('session.surfaces', () => {
    if (o.surfacesThrow) throw new Error('surfaces broke')
    return { value: o.surfaces ?? ['terminal'] }
  })
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.root', () => ({ value: '/repo' }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: key(e.path) in files }))
  on('fs.read', (_: unknown, e: { path: string }) => ({ value: files[key(e.path)] ?? '' }))
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    files[key(e.path)] = e.text
    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', async (_: unknown, e: { argv: string[] }) => {
    gits.push(e.argv)
    const args = e.argv[1] === '-C' ? e.argv.slice(3) : e.argv.slice(1)
    return { value: o.git ? o.git(args) : { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('tool.call', (_: unknown, e: any) => {
    if (e.tool === 'AskUserQuestion') {
      const q = e.questions[0].question
      asked.push(q)
      return { result: { answers: { [q]: o.answer ?? 'Block it' } } }
    }
    ran.push(e)
    return { result: o.output ? o.output(e) : 'ran' }
  })
  return { files, ran, asked, gits }
}

const call = async ($: any, input: Record<string, unknown>) => (await $.tool.call(input as never)) as Answer

const diffOf = (path: string, lines: string[]) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`

// A fake repository: what is staged, changed, untracked and not pushed yet
// `unpushed`: commits on no remote at all. `remotes`: per remote, whether it has
// tracking refs and what it lacks. `reachable`: every commit (a new remote gets all).
// `pushDefault`: the remote a bare git push goes to.
type Remote = { tracking: boolean; lacks: string }
function repo(r: {
  staged?: string
  unstaged?: string
  untracked?: Record<string, string>
  unpushed?: string
  unpushedNames?: string
  throws?: boolean
  remotes?: Record<string, Remote>
  reachable?: string
  pushDefault?: string
}) {
  return (args: string[]): Git => {
    if (r.throws) throw new Error('git could not start')
    const a = args.join(' ')
    const ok = (stdout: string): Git => ({ exitCode: 0, stdout, stderr: '' })
    if (a.includes('check-ignore') || a.includes('--error-unmatch')) return { exitCode: 1, stdout: '', stderr: '' }
    const sub = args.filter((x, n) => !x.startsWith('-') && args[n - 1] !== '-c')[0]
    // What a push range holds: --remotes=<name> what that remote lacks, bare
    // --remotes what no remote has, no --not every commit
    const range = () => {
      const named = a.match(/--remotes=([\w.-]+)/)
      if (named) return r.remotes?.[named[1]]?.lacks ?? ''
      if (a.includes('--not')) return r.unpushed ?? ''
      return r.reachable ?? r.unpushed ?? ''
    }
    if (sub === 'for-each-ref') {
      const name = a.match(/refs\/remotes\/([\w.-]+)/)?.[1] ?? ''
      return ok(r.remotes?.[name]?.tracking ? `abc123 commit\trefs/remotes/${name}/main\n` : '')
    }
    if (sub === 'rev-list') return ok(range() ? '1\n' : '0\n')
    if (sub === 'log') return ok(a.includes('--name-only') ? r.unpushedNames ?? '' : range())
    if (sub === 'ls-files') return ok(Object.keys(r.untracked ?? {}).join('\0'))
    if (sub === 'rev-parse' && a.includes('@{push}')) return r.pushDefault ? ok(`${r.pushDefault}/main\n`) : { exitCode: 128, stdout: '', stderr: 'fatal: no upstream' }
    if (sub === 'rev-parse') return ok('/repo\n')
    if (sub === 'diff' && a.includes('--name-only')) return ok(a.includes('--cached') && r.staged ? [...r.staged.matchAll(/^\+\+\+ b\/(.*)$/gm)].map((m) => m[1]).join('\0') : '')
    if (sub === 'diff') return ok(a.includes('--cached') ? r.staged ?? '' : r.unstaged ?? '')
    return ok('')
  }
}

const KEYED = diffOf('src/a.ts', ['export const pay = 1', `const key = "${FAKE}"`])
const CLEAN = diffOf('src/a.ts', ['export const pay = 1'])

// ---------------------------------------------------------------- the file guard

test('a key in a Write to src/a.ts is blocked when nobody can answer, and the value is never shown', async ($, on) => {
  const h = host(on, { surfaces: [] })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })
  expect(r.deny).toMatch(/Secret Vault blocked this Write: Stripe live key \(line 1\) would be written into a\.ts/)
  expect(r.deny).not.toContain(FAKE)
  expect(r.deny).not.toContain(FAKE.slice(8, 16))
  expect(h.ran).toEqual([])
})

test("a subagent's Write of a key is refused with the reason, nothing asked", async ($, on) => {
  const h = host(on)
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `token: ${FAKE_GH}`, agentId: 'agent-1' })
  expect(r.deny).toMatch(/Nobody can answer the offer to move it to \.env/)
  expect(h.asked).toEqual([])
  expect(h.ran).toEqual([])
})

test('with a person there, blocking is the answer that blocks', async ($, on) => {
  const h = host(on, { answer: 'Block it' })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })
  expect(h.asked.length).toBe(1)
  expect(h.asked[0]).not.toContain(FAKE)
  expect(r.deny).toMatch(/The user blocked this Write/)
  expect(h.ran).toEqual([])
})

test('a dismissed or unknown answer blocks too', async ($, on) => {
  const h = host(on, { answer: 'something typed under Other' })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })
  expect(r.deny).toMatch(/blocked/)
  expect(h.ran).toEqual([])
})

test('allow this once lets the write through as asked', async ($, on) => {
  const h = host(on, { answer: 'Allow this once' })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })
  expect(r.deny).toBe(undefined)
  expect(h.ran.length).toBe(1)
})

test('move it to .env saves the key to .env and .gitignore, writes nothing else, and tells Claude the name only', async ($, on) => {
  const h = host(on, { answer: 'Move it to .env', git: repo({}), files:{ '/repo/.env': `STRIPE_SECRET_KEY=other\n` } })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })
  expect(r.deny).toMatch(/moved Stripe live key \(line 1\) into \/repo\/\.env/)
  // the key already there under that name is kept: the new one gets a free name
  expect(r.deny).toMatch(/as STRIPE_SECRET_KEY_2\b/)
  expect(r.deny).not.toContain(FAKE)
  expect(h.files['/repo/.env']).toBe(`STRIPE_SECRET_KEY=other\nSTRIPE_SECRET_KEY_2=${FAKE}\n`)
  expect(h.files['/repo/.gitignore']).toBe('.env\n')
  expect(h.ran).toEqual([])
})

test('a key written into .env itself is the right place: no question', async ($, on) => {
  const h = host(on, { surfaces: [] })
  const r = await call($, { tool: 'Write', file_path: '/repo/.env.local', content: `STRIPE_SECRET_KEY=${FAKE}\n` })
  expect(r.deny).toBe(undefined)
  expect(h.ran.length).toBe(1)
})

test('.env.example is committed, so a key in it is blocked', async ($, on) => {
  host(on, { surfaces: [] })
  const r = await call($, { tool: 'Write', file_path: '/repo/.env.example', content: `STRIPE_SECRET_KEY=${FAKE}\n` })
  expect(r.deny).toMatch(/blocked this Write/)
})

for (const [tool, input] of [
  ['Edit', { file_path: '/repo/src/a.ts', old_string: 'x', new_string: `const key = "${FAKE}"` }],
  ['MultiEdit', { file_path: '/repo/src/a.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'x', new_string: `k = "${FAKE}"` }] }],
  ['NotebookEdit', { notebook_path: '/repo/n.ipynb', new_source: `KEY = "${FAKE}"` }],
] as const) {
  test(`a key in a ${tool} is blocked too`, async ($, on) => {
    const h = host(on, { surfaces: [] })
    const r = await call($, { tool, ...input })
    expect(r.deny).toMatch(new RegExp(`blocked this ${tool}`))
    expect(h.ran).toEqual([])
  })
}

test('a write with no key runs untouched', async ($, on) => {
  const h = host(on, { surfaces: [] })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: 'const key = process.env.STRIPE_SECRET_KEY\n' })
  expect(r.deny).toBe(undefined)
  expect(h.ran.length).toBe(1)
})

test('a placeholder that becomes a key on its way into src/a.ts is blocked', async ($, on) => {
  const h = host(on, { surfaces: [], output: () => `STRIPE=${FAKE}` })
  const shown = String((await call($, { tool: 'Read', file_path: '/repo/notes.txt' })).result)
  const tag = shown.match(TAG)?.[0] ?? ''
  expect(tag).not.toBe('')
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${tag}"\n` })
  expect(r.deny).toMatch(/blocked this Write/)
  expect(h.ran.length).toBe(1)
})

test('a file guard that throws refuses the write', async ($, on) => {
  const h = host(on, { surfacesThrow: true })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })
  // The plugin's outermost .catch answers for any of its hooks that threw
  expect(r.deny).toMatch(/blocked to be safe/)
  expect(r.deny).not.toContain(FAKE)
  expect(h.ran).toEqual([])
})

// ---------------------------------------------------------------- Bash commits

test('Bash: git commit with a staged key is refused, the value never shown', async ($, on) => {
  const h = host(on, { git: repo({ staged: KEYED }) })
  const r = await call($, { tool: 'Bash', command: 'git commit -m "wip"' })
  expect(r.deny).toMatch(/this commit would carry Stripe live key \(src\/a\.ts:2\)/)
  expect(r.deny).not.toContain(FAKE)
  expect(h.ran).toEqual([])
})

test('Bash: git commit with a clean index runs', async ($, on) => {
  const h = host(on, { git: repo({ staged: CLEAN }) })
  expect((await call($, { tool: 'Bash', command: 'git commit -m "wip"' })).deny).toBe(undefined)
  expect(h.ran.length).toBe(1)
})

test('Bash: git add -A && git commit scans the untracked files it would stage', async ($, on) => {
  host(on, { git: repo({ staged: CLEAN, untracked: { 'config.js': `module.exports = { key: "${FAKE}" }` } }), files: { '/repo/config.js': `module.exports = { key: "${FAKE}" }` } })
  const r = await call($, { tool: 'Bash', command: 'git add -A && git commit -m "wip"' })
  expect(r.deny).toMatch(/would carry Stripe live key \(config\.js:1\)/)
})

test('Bash: git push sends the unpushed commits, and a key in one is refused', async ($, on) => {
  host(on, { git: repo({ unpushed: diffOf('lib/x.py', [`TOKEN = "${FAKE_GH}"`]) }) })
  const r = await call($, { tool: 'Bash', command: 'git push origin main' })
  expect(r.deny).toMatch(/this push would carry GitHub token \(lib\/x\.py:1\)/)
})

test('Bash: a commit scan that throws refuses the call', async ($, on) => {
  const h = host(on, { git: repo({ throws: true }) })
  const r = await call($, { tool: 'Bash', command: 'git commit -m "wip"' })
  expect(r.deny).toMatch(/blocked to be safe/)
  expect(h.ran).toEqual([])
})

// ---------------------------------------------------------------- PowerShell commits

const PS_COMMITS = [
  'git commit -m "wip"',
  'git.exe commit -m wip',
  '& git commit -m wip',
  '& "C:\\Program Files\\Git\\cmd\\git.exe" commit -m wip',
  'Set-Location C:\\repo; git commit -m wip',
  'Write-Output x; git commit -m wip',
  'git `\n  commit -m wip',
  'g`it commit -m wip',
  '$g = "git"; & $g commit -m wip',
  'cmd /c "git commit -m wip"',
  'Start-Process git -ArgumentList "commit -m wip" -Wait',
  'iex "git commit -m wip"',
  'git -C C:\\repo commit -m wip 2>&1 | Out-Null',
]
for (const command of PS_COMMITS) {
  test(`PowerShell: ${JSON.stringify(command)} with a staged key is refused`, async ($, on) => {
    const h = host(on, { git: repo({ staged: KEYED }) })
    const r = await call($, { tool: 'PowerShell', command })
    expect(r.deny).toMatch(/would carry Stripe live key \(src\/a\.ts:2\)/)
    expect(r.deny).not.toContain(FAKE)
    expect(h.ran).toEqual([])
  })
}

test('PowerShell: git commit with a clean index runs', async ($, on) => {
  const h = host(on, { git: repo({ staged: CLEAN }) })
  expect((await call($, { tool: 'PowerShell', command: 'git commit -m "wip"' })).deny).toBe(undefined)
  expect(h.ran.length).toBe(1)
})

test('PowerShell: git push and gh repo create --push with an unpushed key are refused', async ($, on) => {
  host(on, { git: repo({ unpushed: diffOf('lib/x.py', [`TOKEN = "${FAKE_GH}"`]) }) })
  expect((await call($, { tool: 'PowerShell', command: 'git push origin main' })).deny).toMatch(/this push would carry GitHub token/)
  expect((await call($, { tool: 'PowerShell', command: 'gh repo create demo --source . --push --private' })).deny).toMatch(/this push would carry GitHub token/)
})

test('PowerShell: git add .env is refused, .env.example is not', async ($, on) => {
  const h = host(on, { git: repo({}) })
  expect((await call($, { tool: 'PowerShell', command: 'git add .env' })).deny).toMatch(/may stage \.env/)
  expect((await call($, { tool: 'PowerShell', command: 'git add .env.example' })).deny).toBe(undefined)
  expect(h.ran.length).toBe(1)
})

test('PowerShell: a staged .env is refused on commit', async ($, on) => {
  host(on, { git: repo({ staged: diffOf('.env', ['A=1']) }) })
  expect((await call($, { tool: 'PowerShell', command: 'git commit -m wip' })).deny).toMatch(/would include a \.env file/)
})

test('PowerShell: a folder held in a variable or an encoded command is refused, not guessed', async ($, on) => {
  host(on, { git: repo({ staged: CLEAN }) })
  expect((await call($, { tool: 'PowerShell', command: 'git -C $repo commit -m wip' })).deny).toMatch(/couldn't resolve/)
  expect((await call($, { tool: 'PowerShell', command: 'cd $here; git commit -m wip' })).deny).toMatch(/couldn't resolve/)
  expect((await call($, { tool: 'PowerShell', command: 'pwsh -NoProfile -enc ZwBpAHQA' })).deny).toMatch(/encoded PowerShell command/)
})

test('PowerShell: a commit scan that throws refuses the call', async ($, on) => {
  const h = host(on, { git: repo({ throws: true }) })
  const r = await call($, { tool: 'PowerShell', command: 'git commit -m wip' })
  expect(r.deny).toMatch(/blocked to be safe/)
  expect(h.ran).toEqual([])
})

test('PowerShell: a key typed into the commit message is refused', async ($, on) => {
  host(on, { git: repo({ staged: CLEAN }) })
  const r = await call($, { tool: 'PowerShell', command: `git commit -m "key ${FAKE}"` })
  expect(r.deny).toMatch(/own text holds Stripe live key/)
})

// ---------------------------------------------------------------- real values

// A placeholder Claude holds: the key came back hidden from a Read
async function placeholder($: any) {
  const shown = String((await call($, { tool: 'Read', file_path: '/repo/notes.txt' })).result)
  return shown.match(TAG)?.[0] ?? 'no placeholder'
}

// PowerShell never gets a real value: a command that carries a placeholder is
// refused with what to do instead, and nothing runs
const PS_WITH_TAG = [
  (t: string) => `git commit -m "${t}"`,
  (t: string) => `gh issue create --title x --body "${t}"`,
  (t: string) => `Invoke-RestMethod -Uri https://api.example.com -Headers @{ Authorization = "Bearer ${t}" }`,
  (t: string) => `$env:STRIPE_KEY = "${t}"; node app.js`,
  (t: string) => `Set-Content -Path .env -Value "K=${t}"`,
  (t: string) => `Set-Content -Exclude .env src/a.ts "${t}"`,
  (t: string) => `deno eval "console.log('${t}')"`,
  (t: string) => `Copy-Item a.txt //host/share/${t}.txt`,
]
for (const make of PS_WITH_TAG) {
  test(`PowerShell refuses a placeholder in ${JSON.stringify(make('<T>'))}, and never sends the value`, async ($, on) => {
    const h = host(on, { git: repo({ staged: CLEAN }), output: (e) => (e.tool === 'Read' ? `STRIPE=${FAKE}` : 'ok') })
    const tag = await placeholder($)
    expect(tag).toMatch(TAG)
    const r = await call($, { tool: 'PowerShell', command: make(tag) })
    expect(r.deny).toMatch(/PowerShell never gets the real value/)
    expect(r.deny).toMatch(/read it from .env inside the script|use Bash/)
    expect(r.deny).not.toContain(FAKE)
    expect(h.ran.filter((e) => e.tool === 'PowerShell')).toEqual([])
  })
}

test('PowerShell stays out of the restore tools even when configured in', { options: { restoreTools: 'Bash,PowerShell,Write' } }, async ($, on) => {
  const h = host(on, { output: (e) => (e.tool === 'Read' ? `STRIPE=${FAKE}` : 'ok') })
  const tag = await placeholder($)
  const r = await call($, { tool: 'PowerShell', command: `Write-Output "${tag}"` })
  expect(r.deny).toMatch(/PowerShell never gets the real value/)
  expect(h.ran.filter((e) => e.tool === 'PowerShell')).toEqual([])
})

test('PowerShell output is still hidden', async ($, on) => {
  host(on, { output: () => `key is ${FAKE}` })
  const r = await call($, { tool: 'PowerShell', command: 'Get-Content notes.txt' })
  expect(String(r.result)).not.toContain(FAKE)
  expect(String(r.result)).toMatch(TAG)
})

// Bash running PowerShell is PowerShell: a placeholder there is refused too
const BASH_PS = [
  (t: string) => `pwsh -c '& ("gi"+"t") commit -m "${t}"'`,
  (t: string) => `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -Command "Write-Output ${t}"`,
  (t: string) => `cmd /c "powershell -NoProfile -Command echo ${t}"`,
  (t: string) => `env FOO=1 "/c/Program Files/PowerShell/7/pwsh.exe" -c "echo ${t}"`,
  (t: string) => `start pwsh.exe -c "echo ${t}"`,
]
for (const make of BASH_PS) {
  test(`Bash running PowerShell refuses a placeholder: ${JSON.stringify(make('<T>'))}`, async ($, on) => {
    const h = host(on, { git: repo({ staged: CLEAN }), output: (e) => (e.tool === 'Read' ? `STRIPE=${FAKE}` : 'ok') })
    const tag = await placeholder($)
    expect(tag).toMatch(TAG)
    const r = await call($, { tool: 'Bash', command: make(tag) })
    expect(r.deny).toMatch(/PowerShell never gets the real value/)
    expect(r.deny).toMatch(/run it without PowerShell/)
    expect(r.deny).not.toContain(FAKE)
    expect(h.ran.filter((e) => e.tool === 'Bash')).toEqual([])
  })
}

test('plain Bash with a placeholder still gets the real value', async ($, on) => {
  const h = host(on, { output: (e) => (e.tool === 'Read' ? `STRIPE=${FAKE}` : 'ok') })
  const tag = await placeholder($)
  expect((await call($, { tool: 'Bash', command: `STRIPE_KEY=${tag} node app.js` })).deny).toBe(undefined)
  expect(String(h.ran.find((e) => e.tool === 'Bash')?.command)).toContain(FAKE)
})

test('Bash keeps the placeholder in git.exe commit and a split-up commit too', async ($, on) => {
  const h = host(on, { git: repo({ staged: CLEAN }), output: (e) => (e.tool === 'Read' ? `STRIPE=${FAKE}` : 'ok') })
  const tag = await placeholder($)
  await call($, { tool: 'Bash', command: `git.exe commit -m "${tag}"` })
  await call($, { tool: 'Bash', command: `g'i't commit -m "${tag}"` })
  await call($, { tool: 'Bash', command: `git \\\n commit -m "${tag}"` })
  const sent = h.ran.filter((e) => e.tool === 'Bash')
  expect(sent.length).toBe(3)
  for (const e of sent) expect(String(e.command)).not.toContain(FAKE)
})

// ---------------------------------------------------------------- size cap

// Past the scan's 2,000,000 characters the text is refused, never cut short
const PAD = 'x'.repeat(2_000_100) + '\n'

test('a key after 2 MB in a Write is not let through', async ($, on) => {
  const h = host(on, { surfaces: [] })
  const r = await call($, { tool: 'Write', file_path: '/repo/src/big.ts', content: `${PAD}const key = "${FAKE}"
` })
  expect(r.deny).toBeDefined()
  expect(r.deny).not.toContain(FAKE)
  expect(h.ran).toEqual([])
})

test('a key after 2 MB in an untracked file blocks the commit that stages it', async ($, on) => {
  const big = `${PAD}const key = "${FAKE}"
`
  host(on, { git: repo({ staged: CLEAN, untracked: { 'big.js': big } }), files: { '/repo/big.js': big } })
  const r = await call($, { tool: 'Bash', command: 'git add -A && git commit -m wip' })
  expect(r.deny).toMatch(/too large to scan/)
})

test('a key after 2 MB in one file of a staged diff blocks the commit', async ($, on) => {
  host(on, { git: repo({ staged: diffOf('big.ts', ['x'.repeat(2_000_100), `const key = "${FAKE}"`]) }) })
  const r = await call($, { tool: 'PowerShell', command: 'git commit -m wip' })
  expect(r.deny).toMatch(/too large to scan/)
})

// ---------------------------------------------------------------- the push target

// The key is on the private origin already, so no remote lacks it in general;
// a push to another remote would still publish it
const ON_ORIGIN = diffOf('lib/x.py', [`TOKEN = "${FAKE_GH}"`])

test('git push to a second remote that lacks the commit is scanned against that remote', async ($, on) => {
  host(on, { git: repo({ remotes: { origin: { tracking: true, lacks: '' }, public: { tracking: true, lacks: ON_ORIGIN } } }) })
  expect((await call($, { tool: 'Bash', command: 'git push public main' })).deny).toMatch(/this push would carry GitHub token/)
  expect((await call($, { tool: 'PowerShell', command: 'git push public main' })).deny).toMatch(/this push would carry GitHub token/)
})

test('a push to a remote with no tracking refs, or to a URL, sends everything reachable', async ($, on) => {
  host(on, { git: repo({ reachable: ON_ORIGIN, remotes: { origin: { tracking: true, lacks: '' } } }) })
  expect((await call($, { tool: 'Bash', command: 'git push -u public main' })).deny).toMatch(/this push would carry GitHub token/)
  expect((await call($, { tool: 'PowerShell', command: 'git push https://example.com/me/repo.git main' })).deny).toMatch(/this push would carry GitHub token/)
})

test('gh repo create --public --source=. --push scans everything reachable', async ($, on) => {
  host(on, { git: repo({ reachable: ON_ORIGIN, remotes: { origin: { tracking: true, lacks: '' } } }) })
  expect((await call($, { tool: 'Bash', command: 'gh repo create demo --public --source=. --push' })).deny).toMatch(/this push would carry GitHub token/)
  expect((await call($, { tool: 'PowerShell', command: 'gh repo create demo --public --source=. --push' })).deny).toMatch(/this push would carry GitHub token/)
})

test('a bare git push goes to its push remote; one already holding the key runs', async ($, on) => {
  const h = host(on, { git: repo({ reachable: ON_ORIGIN, pushDefault: 'origin', remotes: { origin: { tracking: true, lacks: '' } } }) })
  expect((await call($, { tool: 'Bash', command: 'git push' })).deny).toBe(undefined)
  expect((await call($, { tool: 'PowerShell', command: 'git push origin main' })).deny).toBe(undefined)
  expect(h.ran.length).toBe(2)
})

test('a bare git push whose remote cannot be told is scanned as a new remote', async ($, on) => {
  host(on, { git: repo({ reachable: ON_ORIGIN, remotes: { origin: { tracking: true, lacks: '' } } }) })
  expect((await call($, { tool: 'PowerShell', command: 'git push' })).deny).toMatch(/this push would carry GitHub token/)
  expect((await call($, { tool: 'PowerShell', command: 'git push $remote main' })).deny).toMatch(/this push would carry GitHub token/)
})

// ---------------------------------------------------------------- /mods switch

test('switched off in /mods, Secret Vault steps aside (a key is written, a commit is not scanned)', async ($, on) => {
  const h = host(on, { surfaces: [], git: repo({ staged: KEYED }), files: { '/home/me/.claude/mods/switches.json': JSON.stringify({ 'secret-vault': false }) } })
  expect((await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })).deny).toBe(undefined)
  expect((await call($, { tool: 'PowerShell', command: 'git commit -m wip' })).deny).toBe(undefined)
  expect(h.ran.length).toBe(2)
})

test('a broken switches file leaves every guard on', async ($, on) => {
  host(on, { surfaces: [], files: { '/home/me/.claude/mods/switches.json': '{ not json' } })
  expect((await call($, { tool: 'Write', file_path: '/repo/src/a.ts', content: `const key = "${FAKE}"\n` })).deny).toMatch(/blocked/)
})

// ---------------------------------------------------------------- the pure parts

test('PowerShell is in no restore tools list, default or configured', () => {
  expect([...makeConfig({}).restoreTools]).not.toContain('PowerShell')
  expect([...makeConfig({ restoreTools: 'Bash,PowerShell' }).restoreTools]).toEqual(['Bash'])
})

test('psGitPlan finds the folders a PowerShell commit runs in', () => {
  const plan = (c: string) => psGitPlan(c, isEnvFile, commitTakesTree)
  expect(plan('git commit -m x').dirs).toEqual([''])
  expect(plan('Set-Location C:\\repo; git commit -m x').dirs).toEqual(['C:\\repo'])
  expect(plan('git -C D:\\work commit -m x').dirs).toEqual(['D:\\work'])
  expect(plan('Write-Output x; cd sub; git commit -m x').dirs).toEqual(['', 'sub'])
  expect(plan('popd; git commit -m x').unresolved).not.toBe(null)
  expect(plan('git commit src/a.ts -m x').stages).toBe(true)
  expect(plan('git commit -m "x y"').stages).toBe(false)
  expect(plan('Write-Host "push the button"').push).toEqual([])
})
