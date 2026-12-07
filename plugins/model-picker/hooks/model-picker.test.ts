import { expect, mock, test } from 'claude-code/testing'

// Every $ call the mod makes, answered here, so no real file or model is touched.
function mockAll(on: any, w: { judged: number; ran: (string | undefined)[] }) {
  on('env.get', async () => ({ value: undefined }))
  on('session.id', async () => ({ value: 's1' }))
  on('fs.exists', async () => ({ value: false }))
  on('fs.read', async () => ({ value: '' }))
  on('fs.write', async () => ({ value: undefined }))
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('state.get', async () => ({ value: { value: undefined } }))
  on('state.set', async () => ({ value: undefined }))
  on('ui.open', async () => ({ value: { isPlaced: false } }))
  on('ui.log', async () => ({ value: undefined }))
  on('ui.status', async () => ({ value: undefined }))
  on('model.complete', async () => {
    w.judged += 1
    return { value: { isAnswered: true, text: '{"tier": "fast", "confidence": 0.9, "effort": 0.2, "risky": 0.1}', usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  // The engine beneath: record the model the subagent was started on.
  on('agent.spawn', async (_: unknown, e: { model?: string }) => {
    w.ran.push(e.model)
    return { model: e.model ?? 'inherit', agentId: 'a1' }
  })
}

for (const [name, model, parentModel, judged, ran] of [
  ['a task already asked on Haiku is not judged', 'haiku', 'claude-opus-5-5', 0, 'haiku'],
  ['a task inheriting Haiku is not judged', undefined, 'claude-haiku-5-5', 0, undefined],
  ['a task on Opus is judged and can move down', undefined, 'claude-opus-5-5', 1, 'claude-haiku-5-5'],
] as const) {
  test(name, { timeoutMs: 30000 }, async ($, on) => {
    const w = { judged: 0, ran: [] as (string | undefined)[] }
    mockAll(on, w)
    mock.clock(on, { now: 1_000_000_000_000 })
    await ($.agent.spawn as unknown as (e: object) => Promise<unknown>)({
      subagentType: 'general-purpose',
      description: 'list the files',
      prompt: 'List the files in this folder.',
      model,
      parentModel,
      tool_use_id: 't1',
    })
    expect(w.judged).toBe(judged)
    expect(w.ran).toEqual([ran])
  })
}
