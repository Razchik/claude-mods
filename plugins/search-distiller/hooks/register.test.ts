import { expect, mock, test } from 'claude-code/testing'

// Search commentary well over the 800-token bar, so Haiku would be called.
const LONG = Array.from({ length: 200 }, (_, i) => `Finding ${i}: the figure rose again this quarter in the north.`).join('\n')
const QUESTION = 'Shorten big search results with Haiku in this chat?'

type World = { asked: string[]; answers: string[]; models: number }

// Every $ call the mod makes, answered here, so no real search, file or model is touched.
function mockAll(on: any, w: World) {
  const state: Record<string, unknown> = {}
  const addr = (e: any) => `${(e.ref ?? e).plugin}/${(e.ref ?? e).key}`
  on('state.get', async (_: unknown, e: unknown) => ({ value: { value: state[addr(e)] } }))
  on('state.set', async (_: unknown, e: { value?: unknown }) => {
    state[addr(e)] = e.value
    return { value: { isSet: true } }
  })
  on('env.get', async () => ({ value: undefined }))
  on('session.id', async () => ({ value: 's1' }))
  on('fs.exists', async () => ({ value: false }))
  on('fs.read', async () => ({ value: '' }))
  on('fs.write', async () => ({ value: undefined }))
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('ui.open', async () => ({ value: { isPlaced: false } }))
  on('model.complete', async () => {
    w.models += 1
    return { value: { isAnswered: true, text: '- The north figure rose.', usage: { input_tokens: 3000, output_tokens: 20 } } }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, async (_: unknown, e: { questions: { question: string }[] }) => {
    const q = e.questions[0]?.question ?? ''
    w.asked.push(q)
    const answer = w.answers[w.asked.length - 1]
    if (answer === undefined) throw new Error('dismissed')
    return { result: { questions: e.questions, answers: { [q]: answer } } }
  })
  on('tool.call', { tool: 'WebSearch' }, async (_: unknown, e: { query: string }) => ({
    result: { query: e.query, results: [LONG], durationSeconds: 1 },
  }))
}

for (const [name, answers, asked, models] of [
  ['"No" holds for the chat, with no Haiku call', ['No'], 1, 0],
  ['"Yes" holds for the chat, and each big search is shortened', ['Yes'], 1, 2],
  ['a dismissed question keeps the result and asks again', [], 2, 0],
] as const) {
  test(name, { timeoutMs: 30000 }, async ($, on) => {
    const w: World = { asked: [], answers: [...answers], models: 0 }
    mockAll(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    const search = (query: string, id: string) =>
      ($.tool.call as unknown as (e: object) => Promise<unknown>)({ tool: 'WebSearch', tool_use_id: id, query })
    await search('north figures', 'w1')
    await search('south figures', 'w2')
    expect(w.asked).toEqual(Array.from({ length: asked }, () => QUESTION))
    expect(w.models).toBe(models)
  })
}
