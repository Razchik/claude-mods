import { expect, mock, test } from 'claude-code/testing'

import { liveWords } from './steps'

// The engine hands Windows paths over with backslashes; the fake disk is keyed with slashes.
const posix = (p: string) => p.split(String.fromCharCode(92)).join('/')

/** The `on` a test body is handed. */
type On = Parameters<NonNullable<Parameters<typeof test>[2]>>[1]

type Agent = { id: string; description: string; type: string; status: string }

/** The file `path` names: exact, or a key led by a star that any home can end with. */
const keyOf = (files: Record<string, string>, path: string) =>
  path in files ? path : Object.keys(files).find(k => k.startsWith('*') && path.endsWith(k.slice(1)))

/** Each tool spec the mod registered, newest test only. */
let specs: { isDeferred?: boolean }[] = []

/** Mocks every $ call the mod makes; `files` stands in for the disk. */
function rig(on: On, files: Record<string, string>) {
  const ids = ['agent-a1', 'agent-a2', 'agent-a3']
  const agents: Agent[] = []
  const statuses: (string | undefined)[] = []
  const opened: string[] = []
  const closed: string[] = []
  const ran: string[][] = []
  const toasts: string[] = []
  const sounds: string[] = []
  const session = { id: 'sess1' }

  on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
  on('session.id', async () => ({ value: session.id }) as never)
  on('session.usage', async () => ({ value: { startedAt: 0, context: {}, rateLimits: [], cost: { usd: 0.42 } } }) as never)
  on('session.compact', async ($, e) => ({ messages: e.messages }) as never)
  on('session.end', async ($, e) => {
    // A /clear goes on under a new id.
    if ((e as { reason: string }).reason === 'clear') session.id = 'sess2'
    return { sessionId: (e as { sessionId: string }).sessionId } as never
  })
  on('prompt.compose', async () => ({ sections: [] }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  on('tool.register', async ($, e) => {
    specs.push(e as { isDeferred?: boolean })
    return { value: { tool: 'mcp__subagents__plan' } } as never
  })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('agent.spawn', async ($, e) => {
    const { description, subagentType } = e as { description: string; subagentType: string }
    const id = ids[agents.length]!
    agents.push({ id, description, type: subagentType, status: 'running' })
    return { model: 'claude-opus-5-5', agentId: id } as never
  })
  on('agent.list', async () => ({ value: agents.map(a => ({ ...a })) }) as never)
  on('ui.open', async ($, e) => {
    opened.push((e as { id: string }).id)
    return { value: { isPlaced: true } } as never
  })
  on('ui.close', async ($, e) => {
    closed.push((e as { id: string }).id)
    return { value: undefined } as never
  })
  on('ui.status', async ($, e) => {
    statuses.push((e as { text: string | undefined }).text)
    return { value: undefined } as never
  })
  on('ui.toast', async ($, e) => {
    toasts.push((e as { text: string }).text)
    return { value: undefined } as never
  })
  on('audio.play', async ($, e) => {
    sounds.push(String((e as { clip: { asset?: string } }).clip.asset))
    return { value: undefined } as never
  })
  on('tool.call', async () => ({ result: 'ok' }) as never)
  // Beneath the plugins a pane nobody draws is empty.
  on('ui.render', async ($, e) => {
    const { Box } = $.ui.resolve(e)
    return (<Box />) as never
  })
  on('turn.complete', async () => ({ text: '' }) as never)
  on('fs.exists', async ($, e) => ({ value: keyOf(files, posix((e as { path: string }).path)) !== undefined }) as never)
  on('fs.read', async ($, e) => ({ value: files[keyOf(files, posix((e as { path: string }).path)) ?? ''] ?? '' }) as never)
  on('fs.write', async ($, e) => {
    const { path: raw, text } = e as { path: string; text: string }
    const path = posix(raw)
    files[path] = text
    return { value: undefined } as never
  })
  on('process.run', async ($, e) => {
    const argv = (e as { argv?: string[]; command?: string[] }).argv ?? (e as { command?: string[] }).command ?? []
    ran.push(argv)
    const hit = argv[0] === 'rm' ? keyOf(files, argv[argv.length - 1]!) : undefined
    if (hit) delete files[hit]
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  return { agents, statuses, opened, closed, ran, clock, toasts, sounds, session }
}

type View = { find: (q: object) => Promise<{ text?: string; props: Record<string, unknown> } | undefined>; findAll: (q: object) => Promise<{ text: string; props: Record<string, unknown> }[]> }

/** What the band says: the drawing's alt text on desktop, every text in the terminal. */
async function bandSays(v: View, surface: 'desktop' | 'terminal') {
  if (surface === 'desktop') {
    const svg = await v.find({ type: 'Svg' })
    return svg ? String(svg.props.alt) : ''
  }
  return (await v.findAll({ type: 'Text' })).map(t => t.text).join(' ')
}

/** What the pane says: every Svg's alt text and every text. */
async function paneSays(v: View) {
  const alts = (await v.findAll({ type: 'Svg' })).map(s => String(s.props.alt))
  const texts = (await v.findAll({ type: 'Text' })).map(t => t.text)
  const labels = (await v.findAll({ type: 'Button' })).map(b => String(b.props.label ?? b.text))
  return [...alts, ...texts, ...labels].join('\n')
}

const bandProps = (bodyColumns = 40) => ({ isWorking: true, hasSurvey: false, maxRows: 20, bodyColumns, scroll: {}, view: {} }) as never

/** The plan file this chat writes, whatever the home. */
const planFile = (files: Record<string, string>, sid = 'sess1') => Object.keys(files).find(k => k.endsWith(`/.claude/mods-state/plan-${sid}.json`))

const steps4 = (done: number, live: boolean) =>
  ['Read the brief', 'Draft the outline', 'Build the slides', 'Check the deck'].map((text, i) => ({
    text,
    status: i < done ? 'completed' : i === done && live ? 'in_progress' : 'pending',
  }))

const props = (bodyColumns = 60) => ({ title: 'Subagents', isFocused: false, bodyColumns, placement: 'dock', scroll: {}, view: {} }) as never

const startOn = (surface: 'desktop' | 'terminal') => ({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true }) as never

for (const surface of ['desktop', 'terminal'] as const) {
  // ---------- The agents pane (savvy's) ----------

  test(`two subagents draw as savvy agent rows, then both are done (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { agents, statuses, opened, clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    const spawn = (description: string, subagentType: string, n: number) =>
      $.agent.spawn({ tool_use_id: `spawn${n}`, prompt: 'Do the job.', description, subagentType } as never)
    await spawn('Read the research notes', 'Explore', 1)
    await spawn('Find invoice threads', 'savvy-careful', 2)
    await clock.settle()
    expect(opened, 'pane opened by itself').toContain('helpers')

    await callTool({ tool: 'Read', tool_use_id: 'c1', file_path: '/Users/test/vault/research.md', agentId: 'agent-a1' })
    await callTool({ tool: 'mcp__00000000-0000-0000-0000-00000000000a__search_threads', tool_use_id: 'c2', query: 'invoice', agentId: 'agent-a2' })
    await clock.advance(5_000)

    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props() })
    let says = await paneSays(v)
    expect(says, 'first description').toContain('Read the research notes')
    expect(says, 'second description').toContain('Find invoice threads')
    expect(says, 'Read in words').toContain('Step 1 · Reading research.md')
    expect(says, 'Gmail connector in words').toContain('Gmail: search threads')
    expect(says, 'no raw server id').not.toContain('00000000')
    expect(says, 'Running heading').toMatch(/Running · 2/)
    if (surface === 'desktop') {
      const rows = (await v.findAll({ type: 'Svg' })).map(s => String(s.props.source))
      expect(rows.some(s => s.includes('c-explore run')), 'the Explore pirate walks').toBe(true)
      expect(rows.some(s => s.includes('c-careful run')), 'the careful engineer walks').toBe(true)
      expect(rows.some(s => s.includes('class="tile"')), 'cost, tokens and time tiles').toBe(true)
      expect((await v.findAll({ type: 'Svg' })).some(s => s.props.alt === 'dotted grid'), 'dotted grid backdrop').toBe(true)
    } else {
      expect(await v.findAll({ type: 'Svg' }), 'no Svg on the terminal').toHaveLength(0)
      expect(says, 'careful tier word').toContain('careful · Opus 5.5')
    }
    expect(statuses.every(t => t === undefined), 'no footer status line').toBe(true)

    const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 30000, cache_creation_input_tokens: 2000, model: 'claude-opus-5-5' }
    await $.turn.complete({ answer: 'Found it.', agentId: 'agent-a1', reason: 'answer', durationMs: 4000, isAborted: false, turnId: 't1', usage } as never)
    await clock.settle()
    says = await paneSays(v)
    expect(says, 'finished toggle with its count').toMatch(/Finished · 1/)
    expect(says, 'tokens from the turn').toContain('34k')

    // The 2 s poll sees the second one finish from $.agent.list().
    agents[1]!.status = 'completed'
    await clock.advance(2_100)
    says = await paneSays(v)
    expect(says, 'both finished from the poll').toMatch(/Finished · 2/)
    expect(says, 'running heading gone').not.toMatch(/Running · /)

    // The finished group folds.
    await v.press({ key: 'done' })
    expect(await paneSays(v), 'folded').not.toContain('Read the research notes')
  })

  test(`a helper's card shows its last steps, and All N steps opens the list (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await $.agent.spawn({ tool_use_id: 'spawn1', prompt: 'Do the job.', description: 'Read the research notes', subagentType: 'Explore' } as never)
    await clock.settle()
    for (const f of ['one', 'two', 'three', 'four', 'five'])
      await callTool({ tool: 'Read', tool_use_id: `c-${f}`, file_path: `/Users/test/vault/${f}.md`, agentId: 'agent-a1' })
    await $.turn.complete({ answer: 'Found it.', agentId: 'agent-a1', reason: 'answer', durationMs: 4000, isAborted: false, turnId: 't1', usage: { input_tokens: 10, output_tokens: 10, model: 'claude-opus-5-5' } } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props(60) })
    let says = await paneSays(v)
    expect(says, 'the count of steps').toContain('Done · 5 steps')
    expect(says, 'the way in to the list').toContain('▸ All 5 steps')
    if (surface === 'terminal') {
      expect(says, 'header').toContain('1 subagent in this chat')
      expect(says, 'the last three steps under the lead').toContain('Reading five.md')
      expect(says, 'the last three steps under the lead').toContain('Reading three.md')
      expect(says, 'older steps wait for the list').not.toContain('Reading one.md')
      for (const label of ['Subagent cost', 'Subagent tokens', 'Time']) expect(says, label).toContain(label)
    }
    await v.press({ key: 'steps-agent-a1' })
    says = await paneSays(v)
    for (const f of ['one', 'two', 'three', 'four', 'five']) expect(says, `step ${f} listed`).toContain(`Reading ${f}.md`)
    expect(says, 'the way back').toContain('▾ Hide steps')
    await v.press({ key: 'steps-agent-a1' })
    expect(await paneSays(v), 'closed again').toContain('▸ All 5 steps')
  })

  test(`a pane with helpers uses no filled bars and stays inside its width (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'A very long description of the work this helper is doing today', subagentType: 'general-purpose' } as never)
    await clock.settle()
    await callTool({ tool: 'Read', tool_use_id: 'c1', file_path: '/Users/test/vault/a-rather-long-file-name-for-a-narrow-pane.md', agentId: 'agent-a1' })
    for (const cols of [24, 30, 44, 60, 100]) {
      const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props(cols) })
      expect(await v.find({ key: 'hide' }), `Hide at ${cols}`).toBeDefined()
      for (const b of await v.findAll({})) {
        expect(b.props.backgroundColor, `no filled bar at ${cols}`).toBeUndefined()
        if (surface === 'terminal' && typeof b.props.width === 'number') expect(b.props.width as number, `width at ${cols}`).toBeLessThanOrEqual(cols)
      }
      await (v as unknown as { unmount: () => Promise<void> }).unmount()
    }
  })

  test(`a helper that failed sits under its own Failed heading (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Upload the sheet', subagentType: 'general-purpose' } as never)
    await clock.settle()
    await $.turn.complete({ answer: '', agentId: 'agent-a1', reason: 'error', durationMs: 10, isAborted: false, turnId: 't1' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props(60) })
    const says = await paneSays(v)
    expect(says, 'Failed heading').toMatch(/Failed · 1/)
    expect(says, 'no Finished group for it').not.toMatch(/Finished · /)
    expect(says, 'the card is there').toContain('Upload the sheet')
  })

  test(`compact shows one crab or glyph per agent (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props() })
    await v.press({ key: 'compact' })
    expect(await paneSays(v), 'no full row').not.toContain('Build the landing page')
    expect((await v.find({ key: 'compact' }))?.text ?? '', 'Expand button').toContain('Expand')
    if (surface === 'desktop') expect(String((await v.find({ type: 'Svg' }))?.props.alt), 'summary alt').toContain('1 agents')
    else expect(await v.find({ type: 'Text', text: /●/ }), 'running glyph').toBeDefined()
  })

  test(`a narrow pane keeps its buttons and stays inside its width (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'A very long description of the work this helper is doing today', subagentType: 'general-purpose' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props(30) })
    expect(await v.find({ key: 'hide' }), 'Hide still there').toBeDefined()
    expect(await v.find({ key: 'compact' }), 'Collapse still there').toBeDefined()
    if (surface === 'desktop') {
      for (const s of await v.findAll({ type: 'Svg' })) expect(Number(s.props.width) <= 240, 'no wider than the floor').toBe(true)
    }
  })

  for (const [label, cols] of [['wide', 90], ['narrow', 30]] as const) {
    test(`an empty pane has room to breathe and nothing to scroll, ${label} (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
      const { clock } = rig(on, {})
      await $.session.start(startOn(surface))
      await clock.settle()
      const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props(cols) })
      const says = await paneSays(v)
      expect(says, 'the empty line').toContain('No subagents yet')
      expect(says, 'what to expect').toContain('Claude starts one')
      expect(await v.find({ key: 'hide' }), 'Hide still there').toBeDefined()
      if (surface === 'desktop') {
        const svgs = await v.findAll({ type: 'Svg' })
        const grid = svgs.filter(s => s.props.alt === 'dotted grid').reduce((h, s) => h + Number(s.props.height), 0)
        const content = svgs.filter(s => s.props.alt !== 'dotted grid')
        const stacked = content.reduce((h, s) => h + Number(s.props.height), 0)
        // The grid sizes the pane: it must be at least as tall as everything laid over it (plus the buttons), or the pane scrolls.
        expect(grid, 'grid covers the content').toBeGreaterThanOrEqual(stacked + 20)
        expect(grid, 'and not by a mile').toBeLessThanOrEqual(stacked + 60)
        const w = Math.max(240, Math.min(900, cols * 8 - 8))
        for (const s of svgs) expect(Number(s.props.width), 'inside the width').toBeLessThanOrEqual(w)
        expect(await v.findAll({ type: 'Text', text: /No subagents/ }), 'no loose wrapping Text').toHaveLength(0)
      }
    })
  }

  // ---------- subagents's own behaviours ----------

  test(`switches.json false: the pane draws nothing of its own (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { opened, closed, clock } = rig(on, files)
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props() })
    expect(await paneSays(v), 'drawn while on').toContain('Build the landing page')

    // The switchboard writes the file; the 3 s poll reads it.
    files['*/.claude/mods/switches.json'] = JSON.stringify({ 'subagents': false })
    await clock.advance(3_100)
    expect(closed, 'pane closed').toContain('helpers')
    expect(await paneSays(v), 'nothing of its own').toBe('')
    const r = await $.command.run({ command: 'subagents', args: '' } as never)
    expect(String((r as { text?: string }).text), 'command says off').toContain('Subagents is off')

    // An open request is used up but opens nothing while off; on again, it opens.
    const before = opened.length
    files['*/.claude/mods/.open-subagents-sess1'] = ''
    await clock.advance(3_100)
    expect(opened.length, 'no open while off').toBe(before)
    expect('*/.claude/mods/.open-subagents-sess1' in files, 'request used up while off').toBe(false)
    files['*/.claude/mods/switches.json'] = '{}'
    files['*/.claude/mods/.open-subagents-sess1'] = ''
    await clock.advance(3_100)
    expect(opened.length, 'open request answered').toBe(before + 1)
    expect('*/.claude/mods/.open-subagents-sess1' in files, 'request file removed').toBe(false)
  })

  test(`Hide in the pane writes the shared flag and closes it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { opened, closed, clock } = rig(on, files)
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
    await clock.settle()
    expect(opened, 'opened by itself').toContain('helpers')
    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props() })
    await v.press({ key: 'hide' })
    const sw = Object.keys(files).find(k => k.endsWith('/.claude/mods/switches.json')) ?? ''
    expect(JSON.parse(files[sw] ?? '{}'), 'Hide writes the shared flag').toEqual({ 'subagents:hidden': true })
    expect(closed, 'the pane closes').toContain('helpers')
  })

  test(`hidden, it does not open by itself; cleared, Show opens it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = { '*/.claude/mods/switches.json': JSON.stringify({ 'subagents:hidden': true }) }
    const { opened, clock } = rig(on, files)
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
    await clock.settle()
    expect(opened, 'no auto open while hidden').not.toContain('helpers')

    files['*/.claude/mods/switches.json'] = '{}'
    files['*/.claude/mods/.open-subagents-sess1'] = ''
    await clock.advance(3_100)
    expect(opened, 'Show opens the pane').toContain('helpers')
    const v = await $.ui.mount({ plugin: 'subagents', surface, component: 'Pane', requestId: 'helpers', props: props() })
    expect(await paneSays(v), 'the row draws').toContain('Build the landing page')
  })
}

test('live step words name connectors from the server, the tools, or a tidy fallback', () => {
  // Made-up ids: on a real account each claude.ai connector has its own random id.
  const kit = 'mcp__00000000-0000-0000-0000-0000000000c1__'
  const calls: [Record<string, unknown>, string][] = [
    [{ tool: `${kit}list_landing_pages` }, 'Kit: list landing pages'],
    // list_posts alone could be Kit or Circle; this server already showed it is Kit.
    [{ tool: `${kit}list_posts` }, 'Kit: list posts'],
    [{ tool: 'mcp__00000000-0000-0000-0000-0000000000c2__list_spaces' }, 'Circle: list spaces'],
    [{ tool: 'mcp__00000000-0000-0000-0000-0000000000c3__notion-search', query: 'roadmap' }, 'Notion: search'],
    [{ tool: 'mcp__plugin_demo_fireflies__fireflies_search', query: 'kickoff' }, 'Fireflies: search'],
    [{ tool: 'mcp__claude_ai_Slack__slack_search_public', query: 'launch' }, 'Slack: search public'],
    [{ tool: 'mcp__00000000-0000-0000-0000-0000000000c5__do_something_new' }, 'Connector: do something new'],
    [{ tool: 'mcp__00000000-0000-0000-0000-00000000000b__list_recent_files' }, 'Google Drive: list recent files'],
    [{ tool: 'Read', file_path: '/Users/test/vault/YouTube/videos/mods/pre-outline.md' }, 'Reading pre-outline.md'],
    [{ tool: 'Bash', command: 'ls -la /tmp', description: 'List the temp folder' }, 'Running: List the temp folder'],
    [{ tool: 'PowerShell', command: 'Get-ChildItem', description: 'List the temp folder' }, 'Running: List the temp folder'],
    [{ tool: 'WebFetch', url: 'https://docs.example.com/page' }, 'Opening docs.example.com'],
    [{ tool: 'Skill', skill: 'video-prep' }, 'Using the video-prep skill'],
  ]
  for (const [args, words] of calls) {
    const got = liveWords(String(args.tool), args)
    expect(got, String(args.tool)).toBe(words)
    expect(got, 'no raw server id').not.toContain('00000000')
  }
})

// ---- The plan and the bar above the prompt moved to the overview mod ----
test('subagents registers no plan tool and draws nothing above the prompt', { timeoutMs: 30000 }, async ($, on) => {
  specs = []
  const { clock } = rig(on, {})
  await $.session.start(startOn('terminal'))
  await clock.settle()
  expect(specs, 'no plan tool').toHaveLength(0)
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'TodoWrite', tool_use_id: 't1', todos: [{ content: 'One', status: 'in_progress', activeForm: 'Doing one' }] })
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
  await clock.settle()
  const v = await $.ui.mount({ plugin: 'subagents', surface: 'terminal', component: 'AbovePrompt', props: { isWorking: true, hasSurvey: false, maxRows: 20, bodyColumns: 80, scroll: {}, view: {} } as never })
  expect(await v.find({ key: 'plan-band' }), 'no bar from this mod').toBeUndefined()
})

// ---- Values saved under the old name, helper-desk ----
const SWITCHES = '*/.claude/mods/switches.json'
/** The switch file as last written: a write lands under its full path, not the star key. */
const saved = (files: Record<string, string>) =>
  JSON.parse(files[Object.keys(files).find(k => k !== SWITCHES && k.endsWith('/mods/switches.json')) ?? SWITCHES]!) as unknown
const start = startOn('terminal')

test('a switch set to off under the old name is still off, and moves to the new name', { timeoutMs: 20000 }, async ($, on) => {
  const files: Record<string, string> = { [SWITCHES]: JSON.stringify({ 'helper-desk': false, handoff: false }) }
  const { clock } = rig(on, files)
  await $.session.start(start)
  await clock.settle()
  const r = await $.command.run({ command: 'subagents', args: '' } as never)
  expect(String((r as { text?: string }).text), 'still off').toContain('Subagents is off')
  expect(saved(files), 'key renamed, others kept').toEqual({ handoff: false, 'subagents': false })
})

test('hidden under the old name is still hidden under the new one', { timeoutMs: 20000 }, async ($, on) => {
  const files: Record<string, string> = { [SWITCHES]: JSON.stringify({ 'helper-desk:hidden': true }) }
  const { opened, clock } = rig(on, files)
  await $.session.start(start)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
  await clock.settle()
  expect(opened, 'does not open by itself').not.toContain('helpers')
  expect(saved(files)).toEqual({ 'subagents:hidden': true })
})

test('a value already saved under the new name wins over the old one', { timeoutMs: 20000 }, async ($, on) => {
  const files: Record<string, string> = { [SWITCHES]: JSON.stringify({ 'helper-desk': false, 'subagents': true }) }
  const { clock } = rig(on, files)
  await $.session.start(start)
  await clock.settle()
  const r = await $.command.run({ command: 'subagents', args: '' } as never)
  expect(String((r as { text?: string }).text), 'on').toContain('Subagents opened')
  expect(saved(files)).toEqual({ 'subagents': true })
})

// ---- Values saved under the old name, task-progress ----
test('a switch set to off under task-progress is still off, and moves to subagents', { timeoutMs: 20000 }, async ($, on) => {
  const files: Record<string, string> = { [SWITCHES]: JSON.stringify({ 'task-progress': false, handoff: false }) }
  const { clock } = rig(on, files)
  await $.session.start(start)
  await clock.settle()
  const r = await $.command.run({ command: 'subagents', args: '' } as never)
  expect(String((r as { text?: string }).text), 'still off').toContain('Subagents is off')
  expect(saved(files), 'key renamed, others kept').toEqual({ handoff: false, subagents: false })
})

test('hidden under task-progress is still hidden under subagents', { timeoutMs: 20000 }, async ($, on) => {
  const files: Record<string, string> = { [SWITCHES]: JSON.stringify({ 'task-progress:hidden': true }) }
  const { opened, clock } = rig(on, files)
  await $.session.start(start)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
  await clock.settle()
  expect(opened, 'does not open by itself').not.toContain('helpers')
  expect(saved(files)).toEqual({ 'subagents:hidden': true })
})
