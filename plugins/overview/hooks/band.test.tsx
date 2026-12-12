import { expect, mock, test } from 'claude-code/testing'

import { bandColumns, bandLayout, bandSegments, bandSvg } from './band'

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
function rig(on: On, files: Record<string, string>, commands: { name: string; source: string; plugin: string }[] = [{ name: 'subagents', source: 'plugin', plugin: 'subagents' }]) {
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
  // The Subagents mod is loaded: the crew button can open its pane.
  on('command.list', async () => ({ value: commands.map(c => ({ ...c, description: '' })) }) as never)
  on('session.messages', async () => ({ value: [] }) as never)
  on('tool.register', async ($, e) => {
    specs.push(e as { isDeferred?: boolean })
    return { value: { tool: 'mcp__overview__plan' } } as never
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

const props = (bodyColumns = 60) => ({ title: 'In this chat', isFocused: false, bodyColumns, placement: 'dock', scroll: {}, view: {} }) as never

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
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
    const says = await bandSays(v, surface)
    expect(says, 'count').toContain('Tasks 1/3')
    expect(says, 'percent').toContain('33%')
    expect(await v.find({ type: 'Text', text: /^Now: Write the fix$/ }), 'step at work').toBeDefined()
    const saved = JSON.parse(files[planFile(files)!]!) as { steps: { text: string; status: string }[] }
    expect(saved.steps.map(st => st.status), 'saved for Overview').toEqual(['completed', 'in_progress', 'pending'])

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
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(1, true) })
    await clock.settle()
    const before = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [surface], tools: [], outputStyle: null, traits: [] } as never)
    expect(before.sections.some(s => s.id === 'overview:open-plan'), 'no carry before a compaction').toBe(false)

    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'Make the deck', toolUses: [] }] } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
    expect(await bandSays(v, surface), 'band after compaction').toContain('Tasks 1/4')
    const after = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [surface], tools: [], outputStyle: null, traits: [] } as never)
    const carried = after.sections.find(s => s.id === 'overview:open-plan')
    expect(carried?.text ?? '', 'the plan rides the prompt').toContain('Plan: Make the deck, 1 of 4 steps done.')
    expect(carried?.text ?? '', 'the step at work').toContain('Draft the outline (in progress)')

    // Once the plan is done the carried section goes.
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p2', title: 'Make the deck', steps: steps4(4, false) })
    await clock.settle()
    const done = await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [surface], tools: [], outputStyle: null, traits: [] } as never)
    expect(done.sections.some(s => s.id === 'overview:open-plan'), 'gone once done').toBe(false)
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
    const said = await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', title: 'Monthly report', steps })
    await clock.settle()
    expect(String(said.result), 'saved').toContain('Plan saved')
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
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
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps() })
    expect(await bandSays(v, surface), 'band from TodoWrite').toContain('Tasks 1/3')
    expect(await v.find({ type: 'Text', text: /^Now: Write the summary$/ }), 'current todo').toBeDefined()
    expect(await v.find({ key: 'crew' }), 'no crew count without subagents').toBeUndefined()
    if (surface === 'desktop') {
      const svg = String((await v.find({ type: 'Svg' }))!.props.source)
      expect(svg, "savvy's twinkling dither").toContain('@keyframes tw')
      expect(svg, 'the crab').toContain('c-other')
      expect(svg, 'violet while running').toContain('#8f8cf4')
    }
  })


  test(`the plan tool writes the plan file and draws "2 of 4" (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock, ran } = rig(on, files)
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<{ result?: unknown }>
    const said = await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(2, true) })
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

    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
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
    expect((await v.find({ key: 'crew' }))?.text ?? '', 'crew count').toContain('×1')
    expect(await bandSays(v, surface), 'still 2/4').toContain('Tasks 2/4')

    // The ✕ hides the bar; the next plan update brings it back.
    await v.press({ key: 'plan-dismiss' })
    expect(await v.find({ key: 'plan-band' }), 'dismissed').toBeUndefined()
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p2', title: 'Make the deck', steps: steps4(3, true) })
    await clock.settle()
    expect(await bandSays(v, surface), 'back on the next update').toContain('Tasks 3/4')
  })

  test(`a step finishing raises a toast, and a finished plan holds 20 s then hides (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock, toasts, sounds } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    const plan = (steps: unknown, n: number) => callTool({ tool: 'mcp__overview__plan', tool_use_id: `p${n}`, title: 'Make the deck', steps })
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
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps() })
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
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(1, true) })
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })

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
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: steps4(1, true) })
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps() })
    expect(await v.find({ key: 'plan-band' }), 'drawn while on').toBeDefined()

    files['*/.claude/mods/switches.json'] = JSON.stringify({ 'overview:hidden': true })
    await clock.advance(3_100)
    expect(await v.find({ key: 'plan-band' }), 'hidden: no band').toBeUndefined()

    files['*/.claude/mods/switches.json'] = JSON.stringify({ overview: false })
    await clock.advance(3_100)
    expect(await v.find({ key: 'plan-band' }), 'off: no band').toBeUndefined()
    expect(await v.find({ text: /Tasks|steps/ }), 'off: nothing of its own').toBeUndefined()
    const said = await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p2', steps: steps4(2, true) })
    expect(String(said.result), 'the tool says it is off').toContain('off')
  })

  test(`an 80-column terminal row and a narrow desktop row fit (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', title: 'A rather long title for the job at hand', steps: steps4(1, true) })
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
    await clock.settle()
    for (const cols of [80, 30]) {
      const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(cols) })
      expect(await v.find({ key: 'plan-dismiss' }), `✕ kept at ${cols}`).toBeDefined()
      expect(await v.find({ key: 'crew' }), `crew kept at ${cols}`).toBeDefined()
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

test('where the app has its own list, overview does not ask Claude to keep a second one', { timeoutMs: 30000 }, async ($, on) => {
  const { clock } = rig(on, {})
  await $.session.start(startOn('desktop'))
  await clock.settle()
  const plain = await compose($ as never, ['Read', 'mcp__overview__plan'])
  expect(plain.sections.some(s => s.id === 'overview:plan'), 'asks for the plan where there is no app list').toBe(true)
  const app = await compose($ as never, ['Read', 'mcp__overview__plan', 'mcp__ccd_turn__update_plan'])
  expect(app.sections.some(s => s.id === 'overview:plan'), 'quiet beside the app list').toBe(false)
  // No nudge to make a plan either.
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
  const v = await $.ui.mount({ plugin: 'overview', surface: 'desktop', component: 'AbovePrompt', props: bandProps(80) })
  const says = await bandSays(v, 'desktop')
  expect(says, 'needs input, not done').toContain('Needs input')
  expect(says, 'still 1 of 3').toContain('33%')
  expect(await v.find({ type: 'Text', text: /^Needs your input: Which database\?$/ }), 'the question').toBeDefined()
  expect(toasts.some(t => t.startsWith('All')), 'no "all done" toast').toBe(false)
  expect(sounds, 'the decision sound, not done').toEqual(['sounds/decision.wav'])
  const carried = await compose($ as never, [])
  expect(carried.sections.some(s => s.id === 'overview:open-plan'), 'nothing carried yet').toBe(false)
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  const after = await compose($ as never, [])
  expect(after.sections.find(s => s.id === 'overview:open-plan')?.text ?? '', 'open steps carried').toContain('Run the tests')

  // The person answers: back to work.
  await $.prompt.submit({ text: 'Postgres', source: 'user' } as never)
  await clock.settle()
  expect(await bandSays(v, 'desktop'), 'answered').toContain('Tasks 1/3')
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
  expect((first.context ?? []).join(' '), 'no plan yet: nudge').toContain('mcp__overview__plan')
  const second = await callTool({ tool: 'Bash', tool_use_id: 'b2', command: 'ls' })
  expect(second.context ?? [], 'only once a turn').toHaveLength(0)

  await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: steps4(0, true) })
  const after = await callTool({ tool: 'Read', tool_use_id: 'r1', file_path: '/x' })
  expect(after.context ?? [], 'plan made: quiet').toHaveLength(0)
  expect(planFile(files), 'plan file written for Overview').toBeDefined()
})

// ---------- /clear, sounds off ----------

test('the plan survives /clear: kept under the new session id and carried in the prompt', { timeoutMs: 30000 }, async ($, on) => {
  const files: Record<string, string> = {}
  const { clock } = rig(on, files)
  await $.session.start(startOn('terminal'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(2, true) })
  await clock.settle()
  await $.session.end({ reason: 'clear', sessionId: 'sess1', resume: {} } as never)
  await clock.settle()
  expect(planFile(files, 'sess2'), 'plan file under the new id').toBeDefined()
  const v = await $.ui.mount({ plugin: 'overview', surface: 'terminal', component: 'AbovePrompt', props: bandProps(80) })
  expect(await bandSays(v, 'terminal'), 'band after /clear').toContain('Tasks 2/4')
  const after = await compose($ as never, [])
  expect(after.sections.find(s => s.id === 'overview:open-plan')?.text ?? '', 'carried').toContain('The conversation was cleared')
})

test('sounds can be switched off', { timeoutMs: 30000, options: { sounds: false } }, async ($, on) => {
  const { clock, sounds } = rig(on, {})
  await $.session.start(startOn('desktop'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: [{ text: 'One', status: 'failed' }] })
  await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p2', steps: [{ text: 'One', status: 'completed' }] })
  await clock.settle()
  expect(sounds, 'silent').toHaveLength(0)
})

// ---------- The bar ----------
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

// ---------- One plan for the bar and the To-do list; the crew; old values ----------

const todosOf = (n: number) =>
  [
    { content: 'Pull the numbers', status: n > 0 ? 'completed' : 'in_progress', activeForm: 'Pulling the numbers' },
    { content: 'Write the summary', status: n > 0 ? 'in_progress' : 'pending', activeForm: 'Writing the summary' },
    { content: 'Send the link', status: 'pending', activeForm: 'Sending the link' },
  ]

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the bar and the To-do list are one plan: a TodoWrite fills both, and a second call moves both (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await callTool({ tool: 'TodoWrite', tool_use_id: 't1', todos: todosOf(0) })
    await clock.settle()
    const bar = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
    const pane = await $.ui.mount({ plugin: 'overview', surface, component: 'Pane', requestId: 'overview', props: props(60) })
    expect(await bandSays(bar, surface), 'bar').toContain('Tasks 0/3')
    expect(await pane.find({ type: 'Text', text: /Write the summary/ }), 'list has the step').toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^0 of 3$/ }), 'list counts the same').toBeDefined()

    await callTool({ tool: 'TodoWrite', tool_use_id: 't2', todos: todosOf(1) })
    await clock.settle()
    expect(await bandSays(bar, surface), 'bar moved').toContain('Tasks 1/3')
    expect(await pane.find({ type: 'Text', text: /^1 of 3$/ }), 'list moved with it').toBeDefined()
    // One bar only: this mod draws a single plan row.
    expect((await bar.findAll({ key: 'plan-band' })).length, 'one bar').toBe(1)
  })

  test(`a plan call under an old tool name, mcp__task-progress__plan, draws the bar too (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await callTool({ tool: 'mcp__task-progress__plan', tool_use_id: 'o1', title: 'Make the deck', steps: steps4(1, true) })
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
    expect(await bandSays(v, surface), 'bar').toContain('Tasks 1/4')
  })

  test(`a plan file saved by the old mod loads at start: the bar is back, quietly (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    // What task-progress wrote: an ISO updatedAt, doneAt on done steps, a state, the title.
    const files: Record<string, string> = {
      '*/.claude/mods-state/plan-sess1.json': JSON.stringify({
        title: 'Make the deck',
        steps: [
          { text: 'Read the brief', status: 'completed', doneAt: '2026-12-12T09:00:00.000Z' },
          { text: 'Draft the outline', status: 'in_progress' },
          { text: 'Build the slides', status: 'pending' },
        ],
        state: 'running',
        updatedAt: '2026-12-12T09:05:00.000Z',
      }),
    }
    const { clock, toasts, sounds } = rig(on, files)
    await $.session.start(startOn(surface))
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
    const says = await bandSays(v, surface)
    expect(says, 'plan title').toContain('Make the deck')
    expect(says, 'one of three').toContain('Tasks 1/3')
    expect(toasts, 'no toast on load').toHaveLength(0)
    expect(sounds, 'no sound on load').toHaveLength(0)

  })

  test(`the crew: a spawn shows the count, a finished turn stops "working", and a missing Subagents mod hides the button (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const { clock } = rig(on, {})
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    // A plan with nothing at work: the bar is calm.
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: [{ text: 'Wait', status: 'pending' }] })
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
    expect(await v.find({ key: 'crew' }), 'no crew yet').toBeUndefined()
    const calm = surface === 'desktop' ? String((await v.find({ type: 'Svg' }))!.props.source) : ''

    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
    await clock.settle()
    expect((await v.find({ key: 'crew' }))?.text ?? '', 'count').toContain('×1')
    if (surface === 'desktop') expect(String((await v.find({ type: 'Svg' }))!.props.source) !== calm, 'working: the bar moves').toBe(true)

    // The helper's turn ends: the count stays, "working" stops.
    await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't3', reason: 'answer', agentId: 'agent-a1' } as never)
    await clock.settle()
    expect((await v.find({ key: 'crew' }))?.text ?? '', 'count stays').toContain('×1')
    if (surface === 'desktop') expect(String((await v.find({ type: 'Svg' }))!.props.source) === calm, 'calm again').toBe(true)
  })

  test(`without the Subagents mod, or with it off, there is no crew button, and the bar still works (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock } = rig(on, files, [])
    await $.session.start(startOn(surface))
    const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
    await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: steps4(1, true) })
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'overview', surface, component: 'AbovePrompt', props: bandProps(80) })
    expect(await bandSays(v, surface), 'the bar works').toContain('Tasks 1/4')
    expect(await v.find({ key: 'crew' }), 'no button: nothing to open').toBeUndefined()
    expect(await v.find({ key: 'plan-dismiss' }), 'the X stays').toBeDefined()
  })
}

test('the crew button opens the Subagents pane, and a second press closes it', { timeoutMs: 30000 }, async ($, on) => {
  const { clock, opened, closed } = rig(on, {})
  on('ui.panes', async () => ({ value: opened.includes('helpers') && !closed.includes('helpers') ? [{ id: 'helpers' }] : [] }) as never)
  await $.session.start(startOn('desktop'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: steps4(1, true) })
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
  await clock.settle()
  const v = await $.ui.mount({ plugin: 'overview', surface: 'desktop', component: 'AbovePrompt', props: bandProps(80) })
  await v.press({ key: 'crew' })
  expect(opened, 'the helpers pane opened').toContain('helpers')
  await v.press({ key: 'crew' })
  expect(closed, 'and closed again').toContain('helpers')
})

test('the plan tool is answered even when the mod is off', { timeoutMs: 30000 }, async ($, on) => {
  const files: Record<string, string> = { '*/.claude/mods/switches.json': JSON.stringify({ overview: false }) }
  const { clock } = rig(on, files)
  await $.session.start(startOn('desktop'))
  await clock.settle()
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<{ result?: unknown }>
  const said = await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: steps4(1, true) })
  expect(String(said.result), 'the tool says it is off').toContain('off')
})

test('with the Subagents mod switched off in /mods, the crew button goes, and comes back when it is on again', { timeoutMs: 30000 }, async ($, on) => {
  const files: Record<string, string> = { '*/.claude/mods/switches.json': JSON.stringify({ subagents: false }) }
  const { clock } = rig(on, files)
  await $.session.start(startOn('terminal'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: steps4(1, true) })
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
  await clock.settle()
  const v = await $.ui.mount({ plugin: 'overview', surface: 'terminal', component: 'AbovePrompt', props: bandProps(80) })
  expect(await v.find({ key: 'crew' }), 'off: no button').toBeUndefined()
  expect(await bandSays(v, 'terminal'), 'the bar still works').toContain('Tasks 1/4')
  files['*/.claude/mods/switches.json'] = '{}'
  await clock.advance(3_100)
  expect((await v.find({ key: 'crew' }))?.text ?? '', 'on again: the button is back').toContain('×1')
})

test('reload order: the Subagents mod loading after this one still brings the crew button, within a few seconds', { timeoutMs: 30000 }, async ($, on) => {
  const commands: { name: string; source: string; plugin: string }[] = []
  const { clock } = rig(on, {}, commands)
  await $.session.start(startOn('terminal'))
  const callTool = $.tool.call as unknown as (input: unknown) => Promise<unknown>
  await callTool({ tool: 'mcp__overview__plan', tool_use_id: 'p1', steps: steps4(1, true) })
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Helper', subagentType: 'general-purpose' } as never)
  await clock.settle()
  const v = await $.ui.mount({ plugin: 'overview', surface: 'terminal', component: 'AbovePrompt', props: bandProps(80) })
  expect(await v.find({ key: 'crew' }), 'not loaded yet: no button').toBeUndefined()
  commands.push({ name: 'subagents', source: 'plugin', plugin: 'subagents' })
  await clock.advance(3_100)
  expect(await v.find({ key: 'crew' }), 'loaded: the button appears').toBeDefined()
})
