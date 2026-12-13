import { expect, mock, test } from 'claude-code/testing'

// The engine hands Windows paths over with backslashes; the fake disk is keyed with slashes.
const posix = (p: string) => p.split(String.fromCharCode(92)).join('/')

const props = { title: 'Mods', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as never

for (const surface of ['desktop', 'terminal'] as const) {
  test(`switches a mod off, and Show opens a side pane (${surface})`, { timeoutMs: 20000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const opened: string[] = []
    const find = (end: string) => Object.keys(files).find(k => k.endsWith(end))

    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('session.id', async () => ({ value: 'sid-123' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    const clock = mock.clock(on, { now: new Date(2026, 9, 15, 21, 0).getTime() })
    on('ui.open', async ($, e) => {
      opened.push((e as { id: string }).id)
      return { value: { isPlaced: true } } as never
    })
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
    on('fs.exists', async ($, e) => ({ value: posix((e as { path: string }).path) in files }) as never)
    on('fs.read', async ($, e) => {
      const path = posix((e as { path: string }).path)
      if (!(path in files)) throw new Error(`ENOENT ${path}`)
      return { value: files[path] } as never
    })
    on('fs.write', async ($, e) => {
      const { path: raw, text } = e as { path: string; text: string }
      const path = posix(raw)
      files[path] = text
      return { value: undefined } as never
    })
    on('fs.list', async () => ({ value: [] }) as never)
    mock.env(on, {})

    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.command.run({ command: 'mods', args: '' } as never)
    await clock.settle()
    expect(opened, '/mods opens the pane').toContain('mods')

    const v = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props })
    expect(await v.find({ text: 'Cache Manager' }), 'first row').toBeDefined()
    expect(await v.find({ text: 'Overview' }), 'last row').toBeDefined()
    expect(await v.find({ text: /Off means off in every chat\. Hidden keeps it on but out of sight\. Changes apply within 3 seconds\./ }), 'footer').toBeDefined()
    expect(await v.find({ text: 'New mods appear here by themselves.' }), 'footer line on new mods').toBeDefined()
    expect(await v.find({ text: 'Subagents' }), 'Subagents keeps its name').toBeDefined()
    expect(await v.find({ key: 'show-brain-dump' }), 'no Shown/Hidden on brain-dump').toBeUndefined()
    expect(await v.find({ text: '/cache-manager to show or hide' }), 'tip under Cache Manager').toBeDefined()
    expect(await v.find({ text: '/screen-share to hide private data' }), 'tip under Screen-Share').toBeDefined()

    // Cache Manager: On to Off writes the whole file with its key set to false.
    await v.press({ key: 'toggle-cache-manager' })
    const sw = find('/.claude/mods/switches.json') ?? ''
    expect(sw, 'switches.json written under the home folder').not.toBe('')
    expect(JSON.parse(files[sw] ?? '{}'), 'cache-manager off').toEqual({ 'cache-manager': false })
    expect(await v.find({ text: 'Cache Manager is off in every chat.' }), 'note after the press').toBeDefined()

    // Subagents: Hide, then Show, which clears the flag and leaves the empty request file for this chat.
    await v.press({ key: 'show-subagents' })
    expect(JSON.parse(files[sw] ?? '{}'), 'desk hidden').toEqual({ 'cache-manager': false, 'subagents:hidden': true })
    expect(find('/.claude/mods/.open-subagents-sid-123'), 'no request on Hide').toBeUndefined()
    await v.press({ key: 'show-subagents' })
    expect(JSON.parse(files[sw] ?? '{}'), 'desk shown').toEqual({ 'cache-manager': false })
    const ask = find('/.claude/mods/.open-subagents-sid-123') ?? ''
    expect(ask, 'request file has the session id').not.toBe('')
    expect(files[ask], 'request file is empty').toBe('')

    // Off: Shown/Hidden cannot be pressed for that mod, and On brings the key back out.
    await v.press({ key: 'toggle-subagents' })
    expect(await v.find({ key: 'show-subagents' }), 'no Shown/Hidden button while off').toBeUndefined()
    expect(await v.find({ key: 'show-cache-manager' }), 'nor for Cache Manager, which is off').toBeUndefined()
    expect(JSON.parse(files[sw] ?? '{}'), 'both off').toEqual({ 'cache-manager': false, 'subagents': false })
    await v.press({ key: 'toggle-cache-manager' })
    expect(JSON.parse(files[sw] ?? '{}'), 'cache-manager back on: key removed').toEqual({ 'subagents': false })
  })
}

const helpCommands = [
  { name: 'subagents', description: "Open Savvy's agents pane", source: 'plugin', plugin: 'subagents' },
  { name: 'skins', description: 'Swap the skin', source: 'plugin', plugin: 'skins' },
  { name: 'savings-proof', description: 'Show tokens saved', source: 'plugin', plugin: 'savings-proof' },
  { name: 'clear', description: 'Clear the chat', source: 'builtin' },
  { name: 'mods', description: 'Open the Mods pane', source: 'plugin', plugin: 'mods' },
]

for (const [surface, bodyColumns] of [['desktop', 80], ['terminal', 80], ['desktop', 30], ['terminal', 30]] as const) {
  test(`/mods help and the Help button list commands by mod (${surface}, ${bodyColumns} columns)`, { timeoutMs: 20000 }, async ($, on) => {
    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('session.id', async () => ({ value: 'sid-1' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    on('command.list', async () => ({ value: helpCommands }) as never)
    const clock = mock.clock(on, { now: new Date(2026, 9, 15, 21, 0).getTime() })
    on('ui.open', async () => ({ value: { isPlaced: true } }) as never)
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
    on('fs.exists', async () => ({ value: false }) as never)
    on('fs.read', async () => {
      throw new Error('ENOENT')
    })
    on('fs.write', async () => ({ value: undefined }) as never)
    on('fs.list', async () => ({ value: [] }) as never)
    mock.env(on, {})

    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    const run = (await $.command.run({ command: 'mods', args: 'help' } as never)) as { text?: string }
    await clock.settle()
    expect(run.text ?? '', 'text lists the mods commands').toMatch(/subagents[\s\S]*\/subagents/)

    const p = { ...(props as object), bodyColumns } as never
    const v = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props: p })
    expect(await v.find({ text: '/skins' }), 'skin command').toBeDefined()
    expect(await v.find({ text: 'Swap the skin' }), 'its description').toBeDefined()
    expect(await v.find({ text: 'skins' }), 'grouped under its mod').toBeDefined()
    expect(await v.find({ text: '/clear' }), 'built-ins are not listed').toBeUndefined()
    expect(await v.find({ key: 'help' }), 'Back button').toBeDefined()
    await v.press({ key: 'help' })
    expect(await v.find({ key: 'toggle-subagents' }), 'back on the mod list').toBeDefined()
    await v.press({ key: 'help' })
    expect(await v.find({ text: '/savings-proof' }), 'Help button opens help again').toBeDefined()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`Shown/Hidden on Cache Manager flips its hidden key (${surface})`, { timeoutMs: 20000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const find = (end: string) => Object.keys(files).find(k => k.endsWith(end))
    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('session.id', async () => ({ value: 'sid-123' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    mock.clock(on, { now: new Date(2026, 9, 15, 21, 0).getTime() })
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
    on('fs.exists', async ($, e) => ({ value: posix((e as { path: string }).path) in files }) as never)
    on('fs.read', async ($, e) => {
      const path = posix((e as { path: string }).path)
      if (!(path in files)) throw new Error(`ENOENT ${path}`)
      return { value: files[path] } as never
    })
    on('fs.write', async ($, e) => {
      const { path: raw, text } = e as { path: string; text: string }
      const path = posix(raw)
      files[path] = text
      return { value: undefined } as never
    })
    on('fs.list', async () => ({ value: [] }) as never)
    mock.env(on, {})

    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    const v = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props })
    await v.press({ key: 'show-cache-manager' })
    const sw = find('/.claude/mods/switches.json') ?? ''
    expect(JSON.parse(files[sw] ?? '{}'), 'hidden key set').toEqual({ 'cache-manager:hidden': true })
    expect(await v.find({ text: 'Cache Manager is hidden in every chat.' }), 'note says hidden').toBeDefined()
    expect(await v.find({ text: 'Hidden' }), 'the row reads Hidden').toBeDefined()
    expect(find('/.claude/mods/.open-cache-manager-sid-123'), 'a band mod needs no open request').toBeUndefined()

    await v.press({ key: 'show-cache-manager' })
    expect(JSON.parse(files[sw] ?? '{}'), 'hidden key removed').toEqual({})
    expect(await v.find({ text: 'Cache Manager is shown in every chat.' }), 'note says shown').toBeDefined()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`Open on a pane mod writes the open request only while it is On and Shown (${surface})`, { timeoutMs: 20000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const find = (end: string) => Object.keys(files).find(k => k.endsWith(end))
    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('session.id', async () => ({ value: 'sid-123' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    mock.clock(on, { now: new Date(2026, 9, 15, 21, 0).getTime() })
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
    on('fs.exists', async ($, e) => ({ value: posix((e as { path: string }).path) in files }) as never)
    on('fs.read', async ($, e) => {
      const path = posix((e as { path: string }).path)
      if (!(path in files)) throw new Error(`ENOENT ${path}`)
      return { value: files[path] } as never
    })
    on('fs.write', async ($, e) => {
      const { path: raw, text } = e as { path: string; text: string }
      const path = posix(raw)
      files[path] = text
      return { value: undefined } as never
    })
    on('fs.list', async () => ({ value: [] }) as never)
    mock.env(on, {})

    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    const v = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props })
    for (const name of ['subagents', 'overview']) {
      expect(await v.find({ key: `open-${name}` }), `Open on ${name}`).toBeDefined()
    }
    expect(await v.find({ key: 'open-cache-manager' }), 'no Open on a band mod').toBeUndefined()

    await v.press({ key: 'open-subagents' })
    const ask = find('/.claude/mods/.open-subagents-sid-123') ?? ''
    expect(ask, 'open request written').not.toBe('')
    expect(files[ask], 'request file is empty').toBe('')
    expect(await v.find({ text: 'Subagents opens in this chat within 3 seconds.' }), 'note').toBeDefined()

    // Hidden: Open cannot be pressed.
    await v.press({ key: 'show-overview' })
    expect(await v.find({ key: 'open-overview' }), 'no Open while hidden').toBeUndefined()
    // Off: Open cannot be pressed.
    await v.press({ key: 'toggle-subagents' })
    expect(await v.find({ key: 'open-subagents' }), 'no Open while off').toBeUndefined()
    await v.press({ key: 'show-overview' })
    expect(await v.find({ key: 'open-overview' }), 'Open again on an On and Shown mod').toBeDefined()
  })
}

// A fake machine: the files sit under any home folder, matched by the end of the path.
const disk: Record<string, string> = {
  '/.claude/mods/zeta-notes/.claude-plugin/plugin.json': JSON.stringify({ name: 'zeta-notes', description: 'Keeps short notes beside the chat' }),
  '/.claude/mods/zeta-notes/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/mods/zeta-notes/hooks/register.tsx': "const f = 'switches.json'\nawait $.command.register({ name: 'zeta', description: 'x' })",
  '/.claude/mods/plain-tool/.claude-plugin/plugin.json': JSON.stringify({ name: 'plain-tool', description: 'Does one plain thing' }),
  '/.claude/mods/plain-tool/hooks/hooks.json': JSON.stringify({ modules: ['./register.ts'] }),
  '/.claude/mods/plain-tool/hooks/register.ts': "await $.command.register({ name: 'plain' })",
  '/.claude/mods/not-a-mod/.claude-plugin/plugin.json': JSON.stringify({ name: 'not-a-mod' }),
  '/.claude/mods/not-a-mod/hooks/hooks.json': JSON.stringify({ hooks: {} }),
  '/.claude/mods/mods/.claude-plugin/plugin.json': JSON.stringify({ name: 'mods' }),
  '/.claude/mods/mods/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/mods/subagents/.claude-plugin/plugin.json': JSON.stringify({ name: 'subagents', description: 'long text' }),
  '/.claude/mods/subagents/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/mods/subagents/hooks/register.tsx': "readSwitch('switches.json')",
  '/opt/extra/alpha-env/.claude-plugin/plugin.json': JSON.stringify({ name: 'alpha-env', description: 'Found through the env list' }),
  '/opt/extra/alpha-env/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/opt/extra/alpha-env/hooks/register.tsx': "'switches.json'",
  // A leftover cache folder of a mod that has since been renamed.
  '/.claude/plugins/cache/anthropic/cache-clock/0.4.0/.claude-plugin/plugin.json': JSON.stringify({ name: 'cache-clock' }),
  '/.claude/plugins/cache/anthropic/cache-clock/0.4.0/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/plugins/cache/anthropic/replay-theater/0.1.0/.claude-plugin/plugin.json': JSON.stringify({ name: 'replay-theater', description: 'Replays each edit' }),
  '/.claude/plugins/cache/anthropic/replay-theater/0.1.0/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/plugins/cache/anthropic/replay-theater/0.1.0/hooks/register.tsx': "await $.command.register({ name: 'replay-theater' })",
  // The two names renamed to subagents and overview, still installed: leftovers.
  '/.claude/plugins/cache/anthropic/task-progress/0.11.0/.claude-plugin/plugin.json': JSON.stringify({ name: 'task-progress' }),
  '/.claude/plugins/cache/anthropic/task-progress/0.11.0/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/plugins/cache/anthropic/chat-inventory/0.5.4/.claude-plugin/plugin.json': JSON.stringify({ name: 'chat-inventory' }),
  '/.claude/plugins/cache/anthropic/chat-inventory/0.5.4/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  // Left in the cache after an uninstall: not installed, so not running, so not listed.
  '/.claude/plugins/cache/anthropic/helper-desk/0.5.0/.claude-plugin/plugin.json': JSON.stringify({ name: 'helper-desk' }),
  '/.claude/plugins/cache/anthropic/helper-desk/0.5.0/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  // The install list: only what it names is running.
  '/.claude/plugins/installed_plugins.json': JSON.stringify({
    version: 2,
    plugins: {
      'replay-theater@anthropic': [{ scope: 'user', installPath: '/home/u/.claude/plugins/cache/anthropic/replay-theater/0.1.0', version: '0.1.0' }],
      'cache-clock@anthropic': [{ scope: 'user', installPath: '/home/u/.claude/plugins/cache/anthropic/cache-clock/0.4.0', version: '0.4.0' }],
      'task-progress@anthropic': [{ scope: 'user', installPath: '/home/u/.claude/plugins/cache/anthropic/task-progress/0.11.0', version: '0.11.0' }],
      'chat-inventory@anthropic': [{ scope: 'user', installPath: '/home/u/.claude/plugins/cache/anthropic/chat-inventory/0.5.4', version: '0.5.4' }],
    },
  }),
  '/.claude/dev-mods/sid-123/brand-new/.claude-plugin/plugin.json': JSON.stringify({ name: 'brand-new', description: 'Made in this chat' }),
  '/.claude/dev-mods/sid-123/brand-new/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/dev-mods/sid-123/brand-new/hooks/register.tsx': "'switches.json'",
}
const dirs: Record<string, string[]> = {
  '/.claude/mods': ['zeta-notes', 'plain-tool', 'not-a-mod', 'mods', 'subagents'],
  '/.claude/dev-mods/sid-123': ['brand-new'],
  '/.claude/plugins/cache': ['anthropic'],
  '/.claude/plugins/cache/anthropic': ['replay-theater', 'cache-clock', 'helper-desk', 'task-progress', 'chat-inventory'],
  '/.claude/plugins/cache/anthropic/helper-desk': ['0.5.0'],
  '/.claude/plugins/cache/anthropic/cache-clock': ['0.4.0'],
  '/.claude/plugins/cache/anthropic/replay-theater': ['0.1.0'],
}
const onDisk = (path: string) => Object.keys(disk).find(k => path.endsWith(k))

for (const surface of ['desktop', 'terminal'] as const) {
  test(`finds new mods by itself, and a mod without the switch gets a note (${surface})`, { timeoutMs: 20000 }, async ($, on) => {
    const files: Record<string, string> = {}
    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('session.id', async () => ({ value: 'sid-123' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    mock.clock(on, { now: new Date(2026, 9, 16, 9, 0).getTime() })
    on('ui.open', async () => ({ value: { isPlaced: true } }) as never)
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
    on('fs.exists', async ($, e) => {
      const path = posix((e as { path: string }).path)
      return { value: path in files || onDisk(path) !== undefined } as never
    })
    on('fs.read', async ($, e) => {
      const path = posix((e as { path: string }).path)
      if (path in files) return { value: files[path] } as never
      const k = onDisk(path)
      if (k === undefined) throw new Error(`ENOENT ${path}`)
      return { value: disk[k] } as never
    })
    on('fs.write', async ($, e) => {
      const { path: raw, text } = e as { path: string; text: string }
      const path = posix(raw)
      files[path] = text
      return { value: undefined } as never
    })
    on('fs.list', async ($, e) => {
      const path = posix((e as { path?: string }).path ?? '').replace(/\/+$/, '')
      const dir = Object.keys(dirs).find(k => path.endsWith(k))
      if (dir) return { value: (dirs[dir] ?? []).map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })) } as never
      const names = [...new Set(Object.keys(disk).filter(k => path.endsWith(k.slice(0, k.lastIndexOf('/')))).map(k => k.slice(k.lastIndexOf('/') + 1)))]
      if (!names.length) throw new Error(`ENOENT ${path}`)
      return { value: names.map(name => ({ name, kind: 'file', size: 10, mtimeMs: 0, isLink: false })) } as never
    })
    mock.env(on, { CLAUDE_CODE_PLUGIN_DIRS: '~/.claude/mods/context-meter:/opt/extra/alpha-env/' })

    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.command.run({ command: 'mods', args: '' } as never)
    const v = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props })

    // New mods appear, named from plugin.json, with the description and the slash command.
    expect(await v.find({ text: 'Zeta Notes' }), 'new mod in ~/.claude/mods').toBeDefined()
    expect(await v.find({ text: 'Keeps short notes beside the chat' }), 'its description').toBeDefined()
    expect(await v.find({ text: '/zeta' }), 'its slash command').toBeDefined()
    expect(await v.find({ key: 'toggle-zeta-notes' }), 'it reads switches.json, so it has On/Off').toBeDefined()
    expect(await v.find({ text: 'Alpha Env' }), 'mod from CLAUDE_CODE_PLUGIN_DIRS').toBeDefined()
    expect(await v.find({ text: 'Replay Theater' }), 'mod installed from a marketplace').toBeDefined()
    expect(await v.find({ text: 'Brand New' }), "this chat's own new mod").toBeDefined()
    expect(await v.find({ text: 'This chat only' }), 'labelled This chat only').toBeDefined()

    // No switch in its source: a note and no toggle.
    expect(await v.find({ text: 'Plain Tool' }), 'plain-tool is listed').toBeDefined()
    expect(await v.find({ key: 'toggle-plain-tool' }), 'no toggle for plain-tool').toBeUndefined()
    expect(await v.find({ text: 'Not switchable yet. Ask Claude: add the /mods switch to this mod.' }), 'the note').toBeDefined()

    // Not mods: a plain plugin, and the switchboard itself.
    expect(await v.find({ text: 'Not A Mod' }), 'no modules key, not a mod').toBeUndefined()
    expect(await v.find({ key: 'toggle-mods' }), 'the switchboard skips itself').toBeUndefined()

    // A retired name still running is shown as a leftover, with no switches.
    expect(await v.find({ key: 'toggle-cache-clock' }), 'a leftover has no switch').toBeUndefined()
    expect(await v.find({ key: 'row-cache-clock' }), 'a leftover keeps a row').toBeDefined()
    expect(await v.find({ text: 'Old name of Cache Manager. Still running: remove this copy.' }), 'and says what to do').toBeDefined()
    expect(await v.find({ key: 'row-task-progress' }), 'task-progress is now subagents: its old copy is a leftover').toBeDefined()
    expect(await v.find({ text: 'Old name of Subagents. Still running: remove this copy.' }), 'and says which mod replaced it').toBeDefined()
    expect(await v.find({ key: 'row-chat-inventory' }), 'chat-inventory is now overview: its old copy is a leftover').toBeDefined()
    expect(await v.find({ text: 'Old name of Overview. Still running: remove this copy.' }), 'and says which mod replaced it').toBeDefined()
    expect(await v.find({ key: 'toggle-task-progress' }), 'no switch on either').toBeUndefined()
    expect(await v.find({ text: '3 old copies are still running' }), 'the Now card counts them').toBeDefined()
    expect(await v.find({ key: 'row-helper-desk' }), 'an uninstalled cache folder is not running, so not a leftover').toBeUndefined()
    expect(await v.find({ text: /^\d+ found$/ }), 'header count').toBeDefined()
    expect(await v.find({ text: /\d+ on · \d+ off · \d+ hidden/ }), 'Now card summary').toBeDefined()
    for (const heading of ['Work', 'Safety', 'Meters', 'Other']) expect(await v.find({ key: `section-${heading}` }), `${heading} section`).toBeDefined()
    expect(await v.find({ key: 'section-Look' }), 'no Look section while skins is absent').toBeUndefined()

    // Known ones keep their rows, names and extras.
    expect(await v.find({ text: 'Subagents' }), 'subagents keeps its known name').toBeDefined()
    expect(await v.find({ text: 'long text' }), 'and its known description').toBeUndefined()
    expect(await v.find({ key: 'open-subagents' }), 'and its Open button').toBeDefined()
    expect(await v.find({ key: 'show-cache-manager' }), 'Cache Manager keeps Shown/Hidden').toBeDefined()
    expect(await v.find({ key: 'toggle-brain-dump' }), 'Brain-Dump keeps On/Off').toBeDefined()
    expect(await v.find({ key: 'show-zeta-notes' }), 'a new mod has no Shown/Hidden').toBeUndefined()

    // Order: by section (Work, Safety, Meters, Other); inside one, the old table, then new ones A to Z, then this chat's own, then leftovers.
    const order = (await v.findAll({ type: 'Box' })).map(b => b.key ?? '').filter(k => k.startsWith('row-')).map(k => k.slice(4))
    expect(order, 'grouped by section').toEqual(['handoff', 'brain-dump', 'rule-saver', 'subagents', 'overview', 'replay-theater', 'screen-share', 'cache-manager', 'alpha-env', 'plain-tool', 'zeta-notes', 'brand-new', 'cache-clock', 'chat-inventory', 'task-progress'])

    // A found mod switches like a known one.
    await v.press({ key: 'toggle-zeta-notes' })
    const sw = Object.keys(files).find(k => k.endsWith('/.claude/mods/switches.json')) ?? ''
    expect(JSON.parse(files[sw] ?? '{}'), 'zeta-notes off').toEqual({ 'zeta-notes': false })
    expect(await v.find({ text: 'Zeta Notes is off in every chat.' }), 'note').toBeDefined()

    // A narrow pane still lists every row and keeps the buttons.
    await v.unmount()
    const n = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props: { ...(props as object), bodyColumns: 30 } as never })
    expect(await n.find({ key: 'toggle-subagents' }), 'narrow: On/Off still there').toBeDefined()
    expect(await n.find({ key: 'show-subagents' }), 'narrow: Shown/Hidden still there').toBeDefined()
    expect(await n.find({ key: 'open-subagents' }), 'narrow: Open still there').toBeDefined()
  })
}

// Windows with the config folder on another drive (Nigel's setup), and Linux with CLAUDE_CONFIG_DIR=~/cc.
const setups = [
  { name: 'Windows, config on D:', env: { OS: 'Windows_NT', USERPROFILE: 'C:\\Users\\nigel', CLAUDE_CONFIG_DIR: 'D:\\MyApps\\Claude_Config' }, uname: '', want: 'D:/MyApps/Claude_Config/mods/switches.json' },
  { name: 'Linux, config in ~/cc', env: { HOME: '/home/tom', CLAUDE_CONFIG_DIR: '~/cc' }, uname: 'Linux\n', want: '/home/tom/cc/mods/switches.json' },
] as const
for (const s of setups) {
  test(`switches save in CLAUDE_CONFIG_DIR (${s.name})`, { timeoutMs: 20000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const ran: string[][] = []
    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('session.id', async () => ({ value: 'sid-9' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    const clock = mock.clock(on, { now: new Date(2026, 10, 13, 12, 0).getTime() })
    on('ui.open', async () => ({ value: { isPlaced: true } }) as never)
    on('process.run', async ($, e) => {
      const argv = (e as { argv: string[] }).argv
      ran.push(argv)
      return { value: { exitCode: 0, stdout: argv[0] === 'uname' ? s.uname : '', stderr: '' } } as never
    })
    on('fs.exists', async ($, e) => ({ value: posix((e as { path: string }).path) in files }) as never)
    on('fs.read', async ($, e) => {
      const path = posix((e as { path: string }).path)
      if (!(path in files)) throw new Error(`ENOENT ${path}`)
      return { value: files[path] } as never
    })
    on('fs.write', async ($, e) => {
      const { path: raw, text } = e as { path: string; text: string }
      const path = posix(raw)
      files[path] = text
      return { value: undefined } as never
    })
    on('fs.list', async () => ({ value: [] }) as never)
    mock.env(on, { ...s.env })

    await $.session.start({ source: 'startup', cwd: '/work', surface: 'terminal', isInteractive: true } as never)
    await $.command.run({ command: 'mods', args: '' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'mods', surface: 'terminal', component: 'Pane', requestId: 'mods', props })
    await v.press({ key: 'toggle-cache-manager' })
    // The test host is a Mac, where a D:/ path is read against the plugin folder; on Windows it is the D: drive.
    // On a Windows test host a rooted path such as /home/tom comes through with a drive letter in front.
    const at = Object.keys(files).find(k => k === s.want || k.replace(/^[A-Z]:(?=\/)/, '') === s.want || k.endsWith(`/${s.want}`)) ?? ''
    expect(JSON.parse(files[at] ?? '{}'), `switches.json at ${s.want}; written: ${Object.keys(files).join(', ')}`).toEqual({ 'cache-manager': false })
    expect(await v.find({ text: 'Cache Manager is off in every chat.' }), 'no error note').toBeDefined()
    if ('OS' in s.env) expect(ran.some(a => a[0] === 'mkdir'), 'no mkdir on Windows').toBe(false)
  })
}

for (const [surface, bodyColumns] of [['desktop', 80], ['terminal', 80], ['desktop', 30], ['terminal', 30]] as const) {
  test(`shows each mod's live status line, skips old and broken ones (${surface}, ${bodyColumns} columns)`, { timeoutMs: 20000 }, async ($, on) => {
    const now = new Date(2026, 9, 15, 21, 0).getTime()
    const files: Record<string, string> = {
      '/Users/test/.claude/mods/status/subagents.json': JSON.stringify({ detail: '2 of 5 steps done', tone: 'live', at: now - 5_000 }),
      '/Users/test/.claude/mods/status/cache-manager.json': JSON.stringify({ detail: 'Cache cold', tone: 'warn', at: now - 60_000 }),
      '/Users/test/.claude/mods/status/checkpoint.json': JSON.stringify({ detail: 'from yesterday', tone: 'ok', at: now - 86_400_000 }),
      '/Users/test/.claude/mods/status/rule-saver.json': '{not json',
    }
    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('session.id', async () => ({ value: 'sid-1' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    mock.clock(on, { now })
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
    // The harness may put a drive letter in front of the path, so match on the end.
    const key = (raw: string) => Object.keys(files).find(k => posix(raw).endsWith(k))
    on('fs.exists', async ($, e) => ({ value: key((e as { path: string }).path) !== undefined }) as never)
    on('fs.read', async ($, e) => {
      const k = key((e as { path: string }).path)
      if (!k) throw new Error('ENOENT')
      return { value: files[k] } as never
    })
    on('fs.write', async () => ({ value: undefined }) as never)
    on('fs.list', async () => ({ value: [] }) as never)
    mock.env(on, { OS: 'Linux', HOME: '/Users/test', USERPROFILE: '/Users/test' })

    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    const p = { ...(props as object), bodyColumns } as never
    const v = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props: p })
    expect(await v.find({ text: /2 of 5 steps done/ }), 'Subagents status').toBeDefined()
    expect(await v.find({ text: /Cache cold/ }), 'Cache Manager status').toBeDefined()
    expect(await v.find({ text: /from yesterday/ }), 'old status left out').toBeUndefined()
    expect(await v.find({ text: 'Rule Saver' }), 'a mod with a broken status still gets its row').toBeDefined()
    expect(await v.find({ text: 'Brain-Dump Shaper' }), 'a mod with no status still gets its row').toBeDefined()
  })
}

// Mods with modes: the pane shows every choice, the current one marked, and a press switches it.
const modedDisk = (modeSource: boolean): Record<string, string> => ({
  '/.claude/mods/context-distiller/.claude-plugin/plugin.json': JSON.stringify({ name: 'context-distiller', description: 'Summarizes big files' }),
  '/.claude/mods/context-distiller/hooks/hooks.json': JSON.stringify({ modules: ['./register.tsx'] }),
  '/.claude/mods/context-distiller/hooks/register.tsx': modeSource ? "'switches.json' `${NAME}:mode`" : "'switches.json'",
  '/.claude/mods/efficient-browser-use/.claude-plugin/plugin.json': JSON.stringify({ name: 'efficient-browser-use', description: 'Shrinks pictures' }),
  '/.claude/mods/efficient-browser-use/hooks/hooks.json': JSON.stringify({ modules: ['./register.ts'] }),
  '/.claude/mods/efficient-browser-use/hooks/register.ts': modeSource ? "'switches.json' `${NAME}:mode`" : "'switches.json'",
})

// Stand-ins for a machine holding those two mods. `text` sets switches.json, `read` parses it.
function modedWorld(on: Parameters<NonNullable<Parameters<typeof test>[2]>>[1], modeSource = true) {
  const disk = modedDisk(modeSource)
  const files: Record<string, string> = {}
  const onDisk = (path: string) => Object.keys(disk).find(k => path.endsWith(k))
  const written = () => Object.keys(files).find(k => k.endsWith('/.claude/mods/switches.json'))
  let preset: string | null = null
  const isSwitches = (path: string) => path.endsWith('/.claude/mods/switches.json')
  on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
  on('session.id', async () => ({ value: 'sid-123' }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  mock.clock(on, { now: new Date(2026, 11, 13, 9, 0).getTime() })
  on('ui.open', async () => ({ value: { isPlaced: true } }) as never)
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
  on('fs.exists', async ($, e) => {
    const path = posix((e as { path: string }).path)
    return { value: path in files || (isSwitches(path) && preset !== null) || onDisk(path) !== undefined } as never
  })
  on('fs.read', async ($, e) => {
    const path = posix((e as { path: string }).path)
    if (path in files) return { value: files[path] } as never
    if (isSwitches(path) && preset !== null) return { value: preset } as never
    const k = onDisk(path)
    if (k === undefined) throw new Error(`ENOENT ${path}`)
    return { value: disk[k] } as never
  })
  on('fs.write', async ($, e) => {
    const { path, text } = e as { path: string; text: string }
    files[posix(path)] = text
    return { value: undefined } as never
  })
  on('fs.list', async ($, e) => {
    const path = posix((e as { path?: string }).path ?? '').replace(/\/+$/, '')
    if (path.endsWith('/.claude/mods')) return { value: ['context-distiller', 'efficient-browser-use'].map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })) } as never
    const names = Object.keys(disk).filter(k => path.endsWith(k.slice(0, k.lastIndexOf('/')))).map(k => k.slice(k.lastIndexOf('/') + 1))
    if (!names.length) throw new Error(`ENOENT ${path}`)
    return { value: names.map(name => ({ name, kind: 'file', size: 10, mtimeMs: 0, isLink: false })) } as never
  })
  mock.env(on, {})
  return {
    set: (text: string) => {
      const k = written()
      if (k) files[k] = text
      else preset = text
    },
    text: () => files[written() ?? ''] ?? preset,
    read: () => JSON.parse(files[written() ?? ''] ?? preset ?? '{}') as unknown,
  }
}

type Dollar = Parameters<NonNullable<Parameters<typeof test>[2]>>[0]
async function openPane($: Dollar, surface: 'desktop' | 'terminal', bodyColumns: number) {
  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
  await $.command.run({ command: 'mods', args: '' } as never)
  return $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods', props: { ...(props as object), bodyColumns } as never })
}

for (const [surface, cols] of [['desktop', 80], ['terminal', 80], ['desktop', 40], ['terminal', 24]] as const) {
  test(`shows a mod's modes and a press switches it (${surface}, ${cols} columns)`, { timeoutMs: 20000 }, async ($, on) => {
    const world = modedWorld(on)
    const v = await openPane($, surface, cols)

    for (const choice of ['off', 'suggest', 'auto', 'safe']) expect(await v.find({ key: `mode-context-distiller-${choice}` }), choice).toBeDefined()
    for (const choice of ['off', 'shrink', 'describe']) expect(await v.find({ key: `mode-efficient-browser-use-${choice}` }), choice).toBeDefined()
    expect(await v.find({ key: 'mode-efficient-browser-use-suggest' }), 'each mod has its own choices').toBeUndefined()
    expect(await v.find({ key: 'toggle-context-distiller' }), 'the choices replace On/Off').toBeUndefined()
    expect(await v.find({ key: 'choices-context-distiller' }), 'the choices have their own row').toBeDefined()
    expect(await v.find({ text: '● Suggest' }), 'the default is lit').toBeDefined()
    expect(await v.find({ text: '○ Off' }), 'off is not').toBeDefined()
    expect(await v.find({ text: '● Shrink' })).toBeDefined()
    expect(await v.find({ text: 'Modes apply to every chat too.' }), 'footer').toBeDefined()

    await v.press({ key: 'mode-context-distiller-auto' })
    expect(world.read()).toEqual({ 'context-distiller:mode': 'auto' })
    expect(await v.find({ text: 'Context Distiller: Auto in every chat.' })).toBeDefined()
    expect(await v.find({ text: '● Auto' })).toBeDefined()

    await v.press({ key: 'mode-context-distiller-off' })
    expect(world.read(), 'off leaves the mode').toEqual({ 'context-distiller': false, 'context-distiller:mode': 'auto' })
    expect(await v.find({ text: '● Off' })).toBeDefined()
    expect(await v.find({ text: '○ Auto' }), 'only one choice is lit').toBeDefined()
    expect(await v.find({ text: 'Context Distiller is off in every chat.' })).toBeDefined()
    expect(await v.find({ text: /· 1 off ·/ }), 'the summary counts it').toBeDefined()

    await v.press({ key: 'mode-context-distiller-safe' })
    expect(world.read()).toEqual({ 'context-distiller:mode': 'safe' })
    expect(await v.find({ text: '● Safe' })).toBeDefined()
    expect(await v.find({ text: /· 0 off ·/ })).toBeDefined()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`lights the default for an unknown mode, and Off for a typed off (${surface})`, { timeoutMs: 20000 }, async ($, on) => {
    const world = modedWorld(on)
    world.set(JSON.stringify({ 'context-distiller:mode': 'turbo', 'efficient-browser-use:mode': 'describe' }))
    const v = await openPane($, surface, 80)
    expect(await v.find({ text: '● Suggest' }), 'turbo is not a mode').toBeDefined()
    expect(await v.find({ text: '● Describe' })).toBeDefined()

    world.set(JSON.stringify({ 'context-distiller:mode': 'off' }))
    await v.press({ key: 'help' })
    await v.press({ key: 'help' })
    expect(await v.find({ text: '● Off' }), 'mode off lights Off').toBeDefined()
    expect(await v.find({ text: /· 1 off ·/ }), 'and counts as off').toBeDefined()
  })

  test(`an installed copy that does not read the mode keeps On/Off (${surface})`, { timeoutMs: 20000 }, async ($, on) => {
    modedWorld(on, false)
    const v = await openPane($, surface, 80)
    expect(await v.find({ key: 'toggle-context-distiller' })).toBeDefined()
    expect(await v.find({ key: 'mode-context-distiller-auto' })).toBeUndefined()
    expect(await v.find({ key: 'mode-context-distiller-off' })).toBeUndefined()
  })

  test(`never writes over a broken switches.json (${surface})`, { timeoutMs: 20000 }, async ($, on) => {
    const world = modedWorld(on)
    world.set('{oops')
    const v = await openPane($, surface, 80)
    for (const key of ['mode-context-distiller-auto', 'mode-context-distiller-off', 'toggle-cache-manager', 'show-subagents']) {
      await v.press({ key })
      expect(world.text(), `${key} leaves the file`).toBe('{oops')
      expect(await v.find({ text: /Could not change .*switches\.json is not valid JSON/ }), `${key} says why`).toBeDefined()
    }
  })
}
