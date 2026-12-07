// Changed for claude-mods (2026-12-06): new file. The /mods switchboard turns a mod off in every
// chat with <claude config folder>/mods/switches.json: { "command-guard": false }.
//
// Read on every guarded call (two small local reads), so a switch takes effect at once. A file
// that is missing, broken or unreadable leaves the guard ON: a guard never turns itself off on a doubt.

import type { EngineInterface } from 'claude-code'

const NAME = 'command-guard'

const text = (value: unknown): string => String(value ?? '').trim()

// Each env name is a literal: the engine lists the variables a module reads.
async function switchesPath($: EngineInterface): Promise<string> {
  const windows = text(await $.env.get('OS').catch(() => '')) === 'Windows_NT'
  const profile = text(await $.env.get('USERPROFILE').catch(() => ''))
  const unix = text(await $.env.get('HOME').catch(() => ''))
  const set = text(await $.env.get('CLAUDE_CONFIG_DIR').catch(() => ''))
  const home = (windows ? profile || unix : unix || profile).replace(/\\/g, '/').replace(/\/+$/, '')
  const full = set === '~' ? home : set.startsWith('~/') || set.startsWith('~\\') ? `${home}${set.slice(1)}` : set
  const dir = (full || `${home}/.claude`).replace(/\\/g, '/').replace(/\/+$/, '')

  return `${dir}/mods/switches.json`
}

/** True only when switches.json plainly says `"command-guard": false`. */
export async function isSwitchedOff($: EngineInterface): Promise<boolean> {
  try {
    const path = await switchesPath($)
    if (!(await $.fs.exists(path))) return false
    const json = JSON.parse(String(await $.fs.read(path))) as unknown

    return typeof json === 'object' && json !== null && !Array.isArray(json) && (json as Record<string, unknown>)[NAME] === false
  } catch {
    return false
  }
}
