import { expect, mock, test } from 'claude-code/testing'

import { bandColumns, bandLayout, bandSegments, bandSvg } from './band'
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
    return { value: { tool: 'mcp__task-progress__plan' } } as never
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

const props = (bodyColumns = 60) => ({ title: 'Task Progress', isFocused: false, bodyColumns, placement: 'dock', scroll: {}, view: {} }) as never

const startOn = (surface: 'desktop' | 'terminal') => ({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true }) as never

for (const surface of ['desktop', 'terminal'] as const) {
  // ---------- The brief's tests ----------

  test(`update_plan with 1 of 3 done draws 1/3 (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock } = rig(on, files)
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    const items = [
      { content: 'Look at the setup', status: 'completed' },
      { content: 'Write the fix', status: 'in_progress' },
      { content: 'Run the tests', status: 'pending' },
    ]
    await callTool({ tool: 'mcp__ccd_turn__update_plan', tool_use_id: 'u1', items, scope: 'first_task' })
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps(80) })
    const says = await bandSays(v, surface)
    expect(says, 'count').toContain('Tasks 1/3')
    expect(says, 'percent').toContain('33%')
    expect(await v.find({ type: 'Text', text: /^Now: Write the fix$/ }), 'step at work').toBeDefined()
    const saved = JSON.parse(files[planFile(files)!]!) as { steps: { text: string; status: string }[] }
    expect(saved.steps.map(st => st.status), 'saved for Chat Inventory').toEqual(['completed', 'in_progress', 'pending'])

    // `advance` completes the step at work and starts the next.
    await callTool({ tool: 'mcp__ccd_turn__update_plan', tool_use_id: 'u2', advance: true })
    await clock.settle()
    expect(await bandSays(v, surface), 'advanced').toContain('Tasks 2/3')
    expect(await v.find({ type: 'Text', text: /^Now: Run the tests$/ }), 'next step at work').toBeDefined()

    // The wrap-up checks the list off.
    await callTool({ tool: 'mcp__ccd_turn__wrap_up', tool_use_id: 'w1', recap: 'Done.' })
    await clock.settle()
    expect(await bandSays(v, surface), 'wrapped up').toContain('100%')
  })

  test(`the plan survives session.compact (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(1, true) })
    await clock.settle()
    const before = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [surface], tools: [], outputStyle: null, traits: [] } as never)
    expect(before.sections.some(s => s.id === 'task-progress:open-plan'), 'no carry before a compaction').toBe(false)

    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'Make the deck', toolUses: [] }] } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps(80) })
    expect(await bandSays(v, surface), 'band after compaction').toContain('Tasks 1/4')
    const after = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [surface], tools: [], outputStyle: null, traits: [] } as never)
    const carried = after.sections.find(s => s.id === 'task-progress:open-plan')
    expect(carried?.text ?? '', 'the plan rides the prompt').toContain('Plan: Make the deck, 1 of 4 steps done.')
    expect(carried?.text ?? '', 'the step at work').toContain('Draft the outline (in progress)')

    // Once the plan is done the carried section goes.
    await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p2', title: 'Make the deck', steps: steps4(4, false) })
    await clock.settle()
    const done = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [surface], tools: [], outputStyle: null, traits: [] } as never)
    expect(done.sections.some(s => s.id === 'task-progress:open-plan'), 'gone once done').toBe(false)
  })

  test(`a failed step shows the error state (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock, sounds } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<{ result?: unknown }>
    const steps = [
      { text: 'Pull the numbers', status: 'completed' },
      { text: 'Upload the sheet', status: 'failed' },
      { text: 'Send the link', status: 'pending' },
    ]
    const said = await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', title: 'Monthly report', steps })
    await clock.settle()
    expect(String(said.result), 'saved').toContain('Plan saved')
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps(80) })
    expect(await bandSays(v, surface), 'error label').toContain('Error 1/3')
    expect(await v.find({ type: 'Text', text: /^Failed: Upload the sheet$/ }), 'the failed step under the bar').toBeDefined()
    if (surface === 'desktop') {
      expect(String((await v.find({ type: 'Svg' }))!.props.source), 'red bar').toContain('#C5353E')
    } else {
      expect((await v.findAll({ type: 'Text' })).some(t => /^█+$/.test(t.text) && t.props.color === '#ec9a97'), 'the failed step block is red').toBe(true)
    }
    expect(sounds, 'the error sound').toEqual(['sounds/error.wav'])
  })

  test(`the bar appears for an ordinary to-do list with no savvy worker (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock } = rig(on, files)
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    const todos = [
      { content: 'Pull the numbers', status: 'completed', activeForm: 'Pulling the numbers' },
      { content: 'Write the summary', status: 'in_progress', activeForm: 'Writing the summary' },
      { content: 'Send the link', status: 'pending', activeForm: 'Sending the link' },
    ]
    // A subagent's list is its own: it stays out of the plan.
    await callTool({ tool: 'TodoWrite', tool_use_id: 't0', todos, agentId: 'agent-x' })
    await clock.settle()
    expect(planFile(files), 'no plan from a subagent').toBeUndefined()

    await callTool({ tool: 'TodoWrite', tool_use_id: 't1', todos })
    await clock.settle()
    const saved = JSON.parse(files[planFile(files)!]!) as { steps: { text: string; status: string }[] }
    expect(saved.steps.map(st => st.text), 'todos mirrored').toEqual(['Pull the numbers', 'Write the summary', 'Send the link'])
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps() })
    expect(await bandSays(v, surface), 'band from TodoWrite').toContain('Tasks 1/3')
    expect(await v.find({ type: 'Text', text: /^Now: Write the summary$/ }), 'current todo').toBeDefined()
    expect(await v.find({ key: 'task-progress-crew' }), 'no crew count without subagents').toBeUndefined()
    if (surface === 'desktop') {
      const svg = String((await v.find({ type: 'Svg' }))!.props.source)
      expect(svg, "savvy's twinkling dither").toContain('@keyframes tw')
      expect(svg, 'the crab').toContain('c-other')
      expect(svg, 'violet while running').toContain('#8f8cf4')
    }
  })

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

    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props() })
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
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props(60) })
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
      const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props(cols) })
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
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props(60) })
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
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props() })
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
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props(30) })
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
      const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props(cols) })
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

  // ---------- task-progress's own behaviours ----------

  test(`switches.json false: the pane draws nothing of its own (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { opened, closed, clock } = rig(on, files)
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props() })
    expect(await paneSays(v), 'drawn while on').toContain('Build the landing page')

    // The switchboard writes the file; the 3 s poll reads it.
    files['*/.claude/mods/switches.json'] = JSON.stringify({ 'task-progress': false })
    await clock.advance(3_100)
    expect(closed, 'pane closed').toContain('helpers')
    expect(await paneSays(v), 'nothing of its own').toBe('')
    const r = await $.command.run({ command: 'task-progress', args: '' } as never)
    expect(String((r as { text?: string }).text), 'command says off').toContain('Task Progress is off')

    // An open request is used up but opens nothing while off; on again, it opens.
    const before = opened.length
    files['*/.claude/mods/.open-task-progress-sess1'] = ''
    await clock.advance(3_100)
    expect(opened.length, 'no open while off').toBe(before)
    expect('*/.claude/mods/.open-task-progress-sess1' in files, 'request used up while off').toBe(false)
    files['*/.claude/mods/switches.json'] = '{}'
    files['*/.claude/mods/.open-task-progress-sess1'] = ''
    await clock.advance(3_100)
    expect(opened.length, 'open request answered').toBe(before + 1)
    expect('*/.claude/mods/.open-task-progress-sess1' in files, 'request file removed').toBe(false)
  })

  test(`Hide in the pane writes the shared flag and closes it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { opened, closed, clock } = rig(on, files)
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
    await clock.settle()
    expect(opened, 'opened by itself').toContain('helpers')
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props() })
    await v.press({ key: 'hide' })
    const sw = Object.keys(files).find(k => k.endsWith('/.claude/mods/switches.json')) ?? ''
    expect(JSON.parse(files[sw] ?? '{}'), 'Hide writes the shared flag').toEqual({ 'task-progress:hidden': true })
    expect(closed, 'the pane closes').toContain('helpers')
  })

  test(`hidden, it does not open by itself; cleared, Show opens it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = { '*/.claude/mods/switches.json': JSON.stringify({ 'task-progress:hidden': true }) }
    const { opened, clock } = rig(on, files)
    await $.session.start(startOn(surface))
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
    await clock.settle()
    expect(opened, 'no auto open while hidden').not.toContain('helpers')

    files['*/.claude/mods/switches.json'] = '{}'
    files['*/.claude/mods/.open-task-progress-sess1'] = ''
    await clock.advance(3_100)
    expect(opened, 'Show opens the pane').toContain('helpers')
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'Pane', requestId: 'helpers', props: props() })
    expect(await paneSays(v), 'the row draws').toContain('Build the landing page')
  })

  test(`the plan tool writes the plan file and draws "2 of 4" (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock, ran } = rig(on, files)
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<{ result?: unknown }>
    const said = await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(2, true) })
    await clock.settle()
    expect(String(said.result), 'tool answer').toBe('Plan saved: 2 of 4 steps done.')
    const path = planFile(files)
    expect(path, 'plan file written').toBeDefined()
    expect(ran.some(a => a[0] === 'mkdir' && String(a[a.length - 1]).endsWith('/.claude/mods-state')), 'state folder made').toBe(true)
    const saved = JSON.parse(files[path!]!) as { title: string; steps: { text: string; status: string; doneAt?: string }[]; updatedAt: string }
    expect(saved.title, 'title saved').toBe('Make the deck')
    expect(saved.steps.map(st => st.status), 'statuses saved').toEqual(['completed', 'completed', 'in_progress', 'pending'])
    expect(typeof saved.steps[0]!.doneAt, 'done steps carry a time').toBe('string')
    expect(typeof saved.updatedAt, 'updatedAt').toBe('string')

    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps(80) })
    const says = await bandSays(v, surface)
    expect(says, 'plan title').toContain('Make the deck')
    expect(says, 'count').toContain('Tasks 2/4')
    expect(says, 'percent').toContain('50%')
    expect(await v.find({ type: 'Text', text: /^Now: Build the slides$/ }), 'current step under the bar').toBeDefined()
    if (surface === 'terminal') {
      // One block per step: two done, one at work, one waiting.
      const blocks = (await v.findAll({ type: 'Text' })).map(t => t.text).filter(t => /^[█▓░]+$/.test(t))
      expect(blocks.map(b => b[0]), 'a block per step').toEqual(['█', '█', '▓', '░'])
    }

    // A running subagent brings the crew count; it does not move the bar.
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the slides', subagentType: 'general-purpose' } as never)
    await clock.settle()
    expect((await v.find({ key: 'task-progress-crew' }))?.text ?? '', 'crew count').toContain('×1')
    expect(await bandSays(v, surface), 'still 2/4').toContain('Tasks 2/4')

    // The ✕ hides the bar; the next plan update brings it back.
    await v.press({ key: 'plan-dismiss' })
    expect(await v.find({ key: 'plan-band' }), 'dismissed').toBeUndefined()
    await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p2', title: 'Make the deck', steps: steps4(3, true) })
    await clock.settle()
    expect(await bandSays(v, surface), 'back on the next update').toContain('Tasks 3/4')
  })

  test(`a step finishing raises a toast, and a finished plan holds 20 s then hides (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock, toasts, sounds } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    const plan = (steps: unknown, n: number) => callTool({ tool: 'mcp__task-progress__plan', tool_use_id: `p${n}`, title: 'Make the deck', steps })
    await plan(steps4(1, true), 1)
    await clock.settle()
    expect(toasts, 'no toast for steps already done in a new plan').toHaveLength(0)
    await plan(steps4(2, true), 2)
    await clock.settle()
    expect(toasts, 'the step that finished').toEqual(['Done: Draft the outline'])

    await plan(steps4(4, false), 3)
    await clock.settle()
    expect(toasts[toasts.length - 1], 'whole plan done').toBe('All 4 steps done.')
    expect(sounds, 'the done sound').toEqual(['sounds/done.wav'])
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps() })
    expect(await bandSays(v, surface), 'held at 100%').toContain('100%')
    await clock.advance(19_000)
    expect(await v.find({ key: 'plan-band' }), 'still there before 20 s').toBeDefined()
    await clock.advance(1_500)
    expect(await v.find({ key: 'plan-band' }), 'gone after 20 s').toBeUndefined()

    // A new plan brings the band back.
    await plan(steps4(0, true), 4)
    await clock.settle()
    expect(await bandSays(v, surface), 'new plan shows').toContain('Tasks 0/4')
  })

  test(`a question to the person shows needs input, and the answer clears it (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    let release: () => void = () => undefined
    const asked = new Promise<void>(r => (release = r))
    // Ahead of the rig's catch-all answer, so the question waits for the person.
    on('tool.call', { tool: 'AskUserQuestion' }, async () => {
      await asked
      return { result: 'Blue' } as never
    })
    const { clock, sounds } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(1, true) })
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps(80) })

    const pending = callTool({ tool: 'AskUserQuestion', tool_use_id: 'q1', questions: [{ question: 'Which colour?' }] })
    await clock.settle()
    expect(await bandSays(v, surface), 'needs input').toContain('Needs input')
    expect(await v.find({ type: 'Text', text: /^Needs your input: Which colour\?$/ }), 'the question').toBeDefined()
    expect(sounds, 'the decision sound').toEqual(['sounds/decision.wav'])

    release()
    await pending
    await clock.settle()
    expect(await bandSays(v, surface), 'back to work').toContain('Tasks 1/4')
  })

  test(`off or hidden: the band draws nothing of its own (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock } = rig(on, files)
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<{ result?: unknown }>
    await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', steps: steps4(1, true) })
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps() })
    expect(await v.find({ key: 'plan-band' }), 'drawn while on').toBeDefined()

    files['*/.claude/mods/switches.json'] = JSON.stringify({ 'task-progress:hidden': true })
    await clock.advance(3_100)
    expect(await v.find({ key: 'plan-band' }), 'hidden: no band').toBeUndefined()

    files['*/.claude/mods/switches.json'] = JSON.stringify({ 'task-progress': false })
    await clock.advance(3_100)
    expect(await v.find({ key: 'plan-band' }), 'off: no band').toBeUndefined()
    expect(await v.find({ text: /Tasks|steps/ }), 'off: nothing of its own').toBeUndefined()
    const said = await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p2', steps: steps4(2, true) })
    expect(String(said.result), 'the tool says it is off').toContain('off')
  })

  test(`an 80-column terminal row and a narrow desktop row fit (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', title: 'A rather long title for the job at hand', steps: steps4(1, true) })
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
    await clock.settle()
    for (const cols of [80, 30]) {
      const v = await $.ui.mount({ plugin: 'task-progress', surface, component: 'AbovePrompt', props: bandProps(cols) })
      expect(await v.find({ key: 'plan-dismiss' }), `✕ kept at ${cols}`).toBeDefined()
      expect(await v.find({ key: 'task-progress-crew' }), `crew kept at ${cols}`).toBeDefined()
      if (surface === 'desktop') {
        expect(Number((await v.find({ type: 'Svg' }))!.props.width) <= Math.max(180, cols * 8 - 96), `svg inside ${cols} columns`).toBe(true)
      } else {
        const row = await v.find({ key: 'plan-row' })
        expect(row, 'row drawn').toBeDefined()
      }
    }
  })
}

// ---------- Layout sums: nothing overlaps at any width ----------

test('desktop band layout: title, bar and pill end before the percent at every width', () => {
  for (const W of [180, 200, 240, 320, 480, 800, 1600]) {
    for (const label of ['Tasks 12/20', 'Needs input', 'Error 3/9', 'Done']) {
      const l = bandLayout('A rather long title for the job at hand', label, W)
      // The percent is right-aligned at percentX; "100%" is about 27px at 12.5px.
      const percentLeft = l.percentX - 28
      expect(l.barX + l.barW <= percentLeft, `bar before percent at ${W} (${label})`).toBe(true)
      expect(l.pillW <= l.barW, `pill inside the bar at ${W} (${label})`).toBe(true)
    }
  }
})

test('desktop band twinkle: a redraw picks up where the clock is, not from the start', () => {
  const view = { title: 'Plan', state: 'running', done: 1, running: 1, total: 3 }
  // Where each of the four dot groups is in its cycle when the drawing is made.
  const offsets = (now: number) => [...bandSvg(view as never, 800, true, now).matchAll(/\.t\d\{animation:tw ([\d.]+)s ease-in-out -([\d.]+)s infinite\}/g)].map(m => ({ period: Number(m[1]), at: Number(m[2]) }))
  const first = offsets(1_000_000_000_000)
  const later = offsets(1_000_000_001_000)
  expect(first.length).toBe(4)
  for (const [i, g] of first.entries()) {
    expect(Math.abs(((later[i]!.at - g.at + g.period) % g.period) - 1) < 0.01, `group ${i} moved on by one second`).toBe(true)
  }
})

test('terminal band columns: the row fits 80, 60 and 40 columns', () => {
  for (const cols of [80, 60, 40]) {
    for (const label of ['Tasks 12/20', 'Needs input', 'Error 3/9']) {
      const c = bandColumns('A rather long title for the job at hand', label, '100%', '×3', cols)
      // Title, bar, label, crew and ✕ always; the percent and the crab when kept; a gap of 2 between parts.
      const parts = [c.titleW, c.barW, label.length, 2, 1, ...(c.hasPercent ? [4] : []), ...(c.hasCrab ? [1] : [])]
      const used = parts.reduce((s, n) => s + n, 0) + (parts.length - 1) * 2
      expect(used <= cols, `${used} of ${cols} columns (${label})`).toBe(true)
      expect(c.barW >= 6 && c.titleW >= 4, `bar and title keep a minimum at ${cols}`).toBe(true)
      if (cols >= 80) expect(c.hasPercent && c.hasCrab, 'all parts at 80').toBe(true)
    }
  }
})

// ---------- Prompt and app list ----------

const compose = ($: { prompt: { compose: (e: never) => Promise<{ sections: readonly { id: string; text: string }[] }> } }, tools: string[]) =>
  $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'], tools, outputStyle: null, traits: [] } as never)

test('where the app has its own list, task-progress does not ask Claude to keep a second one', { timeoutMs: 30000 }, async ($, on) => {
  const { clock } = rig(on, {})
  await $.session.start(startOn('desktop'))
  await clock.settle()
  const plain = await compose($ as never, ['Read', 'mcp__task-progress__plan'])
  expect(plain.sections.some(s => s.id === 'task-progress:plan'), 'asks for the task-progress plan where there is no app list').toBe(true)
  const app = await compose($ as never, ['Read', 'mcp__task-progress__plan', 'mcp__ccd_turn__update_plan'])
  expect(app.sections.some(s => s.id === 'task-progress:plan'), 'quiet beside the app list').toBe(false)
  // No nudge to make an task-progress plan either.
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<{ context?: string[] }>
  const first = await callTool({ tool: 'Bash', tool_use_id: 'b1', command: 'ls' })
  expect(first.context ?? [], 'no nudge beside the app list').toHaveLength(0)
})

test('a wrap-up blocked on the person leaves the plan open and shows needs input', { timeoutMs: 30000 }, async ($, on) => {
  const { clock, toasts, sounds } = rig(on, {})
  // Beneath the plugins a prompt goes on as sent.
  on('prompt.submit', async ($, e) => e as never)
  await $.session.start(startOn('desktop'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  const items = [
    { content: 'Look at the setup', status: 'completed' },
    { content: 'Write the fix', status: 'in_progress' },
    { content: 'Run the tests', status: 'pending' },
  ]
  await callTool({ tool: 'mcp__ccd_turn__update_plan', tool_use_id: 'u1', items, scope: 'first_task' })
  await callTool({ tool: 'mcp__ccd_turn__wrap_up', tool_use_id: 'w1', recap: 'Stuck.', ask: 'Which database?', blocked: true, actions: [] })
  await clock.settle()
  const v = await $.ui.mount({ plugin: 'task-progress', surface: 'desktop', component: 'AbovePrompt', props: bandProps(80) })
  const says = await bandSays(v, 'desktop')
  expect(says, 'needs input, not done').toContain('Needs input')
  expect(says, 'still 1 of 3').toContain('33%')
  expect(await v.find({ type: 'Text', text: /^Needs your input: Which database\?$/ }), 'the question').toBeDefined()
  expect(toasts.some(t => t.startsWith('All')), 'no "all done" toast').toBe(false)
  expect(sounds, 'the decision sound, not done').toEqual(['sounds/decision.wav'])
  const carried = await compose($ as never, [])
  expect(carried.sections.some(s => s.id === 'task-progress:open-plan'), 'nothing carried yet').toBe(false)
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  const after = await compose($ as never, [])
  expect(after.sections.find(s => s.id === 'task-progress:open-plan')?.text ?? '', 'open steps carried').toContain('Run the tests')

  // The person answers: back to work.
  await $.prompt.submit({ text: 'Postgres', source: 'user' } as never)
  await clock.settle()
  expect(await bandSays(v, 'desktop'), 'answered').toContain('Tasks 1/3')
})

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

test('the plan tool sits in front, and work without a plan gets one nudge', { timeoutMs: 30000 }, async ($, on) => {
  specs = []
  const files: Record<string, string> = {}
  const { clock } = rig(on, files)
  await $.session.start(startOn('desktop'))
  await clock.settle()
  expect(specs[0]?.isDeferred, 'not behind ToolSearch').toBe(false)

  const callTool = $.tool.call as unknown as (input: unknown) => Promise<{ result?: unknown; context?: string[] }>
  const first = await callTool({ tool: 'PowerShell', tool_use_id: 'b1', command: 'ls' })
  expect((first.context ?? []).join(' '), 'no plan yet: nudge').toContain('mcp__task-progress__plan')
  const second = await callTool({ tool: 'Bash', tool_use_id: 'b2', command: 'ls' })
  expect(second.context ?? [], 'only once a turn').toHaveLength(0)

  await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', steps: steps4(0, true) })
  const after = await callTool({ tool: 'Read', tool_use_id: 'r1', file_path: '/x' })
  expect(after.context ?? [], 'plan made: quiet').toHaveLength(0)
  expect(planFile(files), 'plan file written for Chat Inventory').toBeDefined()
})

// ---------- /clear, sounds off ----------

test('the plan survives /clear: kept under the new session id and carried in the prompt', { timeoutMs: 30000 }, async ($, on) => {
  const files: Record<string, string> = {}
  const { clock } = rig(on, files)
  await $.session.start(startOn('terminal'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(2, true) })
  await clock.settle()
  await $.session.end({ reason: 'clear', sessionId: 'sess1', resume: {} } as never)
  await clock.settle()
  expect(planFile(files, 'sess2'), 'plan file under the new id').toBeDefined()
  const v = await $.ui.mount({ plugin: 'task-progress', surface: 'terminal', component: 'AbovePrompt', props: bandProps(80) })
  expect(await bandSays(v, 'terminal'), 'band after /clear').toContain('Tasks 2/4')
  const after = await compose($ as never, [])
  expect(after.sections.find(s => s.id === 'task-progress:open-plan')?.text ?? '', 'carried').toContain('The conversation was cleared')
})

test('sounds can be switched off', { timeoutMs: 30000, options: { sounds: false } }, async ($, on) => {
  const { clock, sounds } = rig(on, {})
  await $.session.start(startOn('desktop'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p1', steps: [{ text: 'One', status: 'failed' }] })
  await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'p2', steps: [{ text: 'One', status: 'completed' }] })
  await clock.settle()
  expect(sounds, 'silent').toHaveLength(0)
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
  const r = await $.command.run({ command: 'task-progress', args: '' } as never)
  expect(String((r as { text?: string }).text), 'still off').toContain('Task Progress is off')
  expect(saved(files), 'key renamed, others kept').toEqual({ handoff: false, 'task-progress': false })
})

test('hidden under the old name is still hidden under the new one', { timeoutMs: 20000 }, async ($, on) => {
  const files: Record<string, string> = { [SWITCHES]: JSON.stringify({ 'helper-desk:hidden': true }) }
  const { opened, clock } = rig(on, files)
  await $.session.start(start)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Build the landing page', subagentType: 'general-purpose' } as never)
  await clock.settle()
  expect(opened, 'does not open by itself').not.toContain('helpers')
  expect(saved(files)).toEqual({ 'task-progress:hidden': true })
})

test('a value already saved under the new name wins over the old one', { timeoutMs: 20000 }, async ($, on) => {
  const files: Record<string, string> = { [SWITCHES]: JSON.stringify({ 'helper-desk': false, 'task-progress': true }) }
  const { clock } = rig(on, files)
  await $.session.start(start)
  await clock.settle()
  const r = await $.command.run({ command: 'task-progress', args: '' } as never)
  expect(String((r as { text?: string }).text), 'on').toContain('Task Progress opened')
  expect(saved(files)).toEqual({ 'task-progress': true })
})

test('the terminal bar: a segment per step, filling the width, or run on when there are too many', () => {
  const st = (...a: ('completed' | 'in_progress' | 'pending' | 'failed')[]) => a.map(status => ({ status }))
  const width = (r: { text: string }[]) => r.reduce((n, x) => n + x.text.length, 0)
  for (const w of [8, 24, 59, 79]) {
    const r = bandSegments(st('completed', 'completed', 'in_progress', 'pending', 'pending'), w)
    expect(width(r), `fills ${w}`).toBe(w)
    expect(r.filter(x => x.text.trim()).map(x => x.text[0])).toEqual(['█', '█', '▓', '░', '░'])
  }
  // Too many steps for gaps: no gap columns, still the full width and an order that reads.
  const many = bandSegments(st(...Array<'completed'>(10).fill('completed'), 'in_progress', ...Array<'pending'>(9).fill('pending')), 30)
  expect(width(many)).toBe(30)
  expect(many.some(x => x.text === ' ')).toBe(false)
  expect(bandSegments([], 30)).toEqual([])
})
