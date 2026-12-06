import type { EngineInterface } from 'claude-code'
import { claudeDirOf } from './platform'

// A mod's live status line. Each reporting mod writes <config>/mods/status/<name>.json:
//   { "detail": "3 files saved", "tone": "ok", "at": 1765000000000 }
// The Mods pane reads it. A mod that never writes one still gets a row.
// Each reporting mod carries its own small status.ts that writes it; this file only reads.

export const TONES = ['idle', 'live', 'ok', 'warn', 'bad'] as const
export type Tone = (typeof TONES)[number]
export type Status = { detail: string; tone: Tone; at: number }

// Older than this and the line is not shown: a mod that went quiet should not look live.
export const STALE_MS = 15 * 60_000

function dirOf($: EngineInterface) {
  return `${claudeDirOf($)}/mods/status`
}

// Reads one status file's text. Anything that is not a full status is dropped.
export function parseStatus(raw: string): Status | undefined {
  try {
    const v = JSON.parse(raw) as Partial<Status> | null
    if (!v || typeof v.detail !== 'string' || typeof v.at !== 'number' || !Number.isFinite(v.at)) return undefined
    if (!(TONES as readonly string[]).includes(v.tone as string)) return undefined
    const detail = v.detail.replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!detail) return undefined
    return { detail, tone: v.tone as Tone, at: v.at }
  } catch {
    return undefined
  }
}

export function isFresh(s: Status, now: number) {
  return now - s.at <= STALE_MS && s.at <= now + 60_000
}


// The fresh status of each named mod. A missing, broken or old file is left out.
export async function readStatuses($: EngineInterface, names: readonly string[], now: number) {
  const out: Record<string, Status> = {}
  for (const name of names) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) continue
    try {
      const path = `${dirOf($)}/${name}.json`
      const s = parseStatus(String(await $.fs.read(path)))
      if (s && isFresh(s, now)) out[name] = s
    } catch {
      // a status that cannot be read is no status
    }
  }
  return out
}
