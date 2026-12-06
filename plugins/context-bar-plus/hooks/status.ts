// Added for claude-mods (2026-12-06): the live status line the Mods pane shows for this mod.
// One small file, <claude config folder>/mods/status/<mod>.json:
//   { "detail": "...", "tone": "idle" | "live" | "ok" | "warn" | "bad", "at": <ms since 1970> }
// The pane drops a line older than 15 minutes. A failed write is never worth a failed hook, so
// publishStatus swallows its own errors. Same file in every mod that reports.

import type { EngineInterface } from 'claude-code'

export type Tone = 'idle' | 'live' | 'ok' | 'warn' | 'bad'

const NAME = 'context-bar-plus'
const text = (value: unknown): string => String(value ?? '').trim()

// Each env name is a literal: the engine lists the variables a module reads.
async function statusPath($: EngineInterface): Promise<string> {
  const windows = text(await $.env.get('OS').catch(() => '')) === 'Windows_NT'
  const profile = text(await $.env.get('USERPROFILE').catch(() => ''))
  const unix = text(await $.env.get('HOME').catch(() => ''))
  const set = text(await $.env.get('CLAUDE_CONFIG_DIR').catch(() => ''))
  const home = (windows ? profile || unix : unix || profile).replace(/\\/g, '/').replace(/\/+$/, '')
  const full = set === '~' ? home : set.startsWith('~/') || set.startsWith('~\\') ? `${home}${set.slice(1)}` : set
  const dir = (full || `${home}/.claude`).replace(/\\/g, '/').replace(/\/+$/, '')

  return `${dir}/mods/status/${NAME}.json`
}

let last = ''
let lastAt = 0

// Writes the line when it changed, or when the last one is a minute old (so it stays fresh).
export async function publishStatus($: EngineInterface, detail: string, tone: Tone): Promise<void> {
  try {
    const now = await $.clock.now()
    const key = `${tone}|${detail}`
    if (key === last && now - lastAt < 60_000) return
    last = key
    lastAt = now
    await $.fs.write(await statusPath($), JSON.stringify({ detail: detail.slice(0, 120), tone, at: now }))
  } catch {
    // no status is better than a broken hook
  }
}
