# Mod Modes in the Mods Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, one task per chat, no subagents (the user's standing rule). Steps use checkbox (`- [ ]`) syntax. `TASKS.md` in this folder is the tracker (T28 to T33 are Tasks 1 to 6).

**Goal:** The Mods pane shows each moded mod's current mode (or Off) and switches it with one click.

**Architecture:** The mode moves from each mod's private store into `<config>/mods/switches.json`, which the pane writes and every mod already polls every 3 seconds. The pane draws one button per choice; each mod reads its key, applies changes, and writes it from its own command.

**Tech Stack:** Claude Code mods (TypeScript / TSX), `claude plugin validate` and `claude plugin test`.

**Spec:** `docs/superpowers/specs/2026-12-13-mod-modes-in-pane-design.md`

## Global Constraints

- Keys: `"<mod>": false` is off; `"<mod>:mode": "<value>"` is the mode. Missing or unrecognised value means the default.
- Every write: read the file again, change only your own keys, write `JSON.stringify(json, null, 2) + "\n"` to `${claudeDirOf($)}/mods/switches.json`. `$.fs.write` creates the folder.
- File exists but is unreadable or not a JSON object: write nothing, change nothing.
- Work rules are those in `TASKS.md` "How to work": tests first, `validate` and `test` on the changed mod, `terminal` and `desktop` render tests including narrow, commit on `main` with the `claude-mods` identity, never push or install, say the screen was not seen.
- Each task bumps `version` in the mod's `plugin.json` and in `.claude-plugin/marketplace.json`, and updates its README and the root README row if the text there changes.

## The shared mode pattern (Tasks 1 to 5)

Plugins cannot share code, so each mod carries its own copy.

```ts
/** false, and nothing written, when the file cannot be read or is not a JSON object. */
async function writeSwitches($: EngineInterface, change: (json: Record<string, unknown>) => void): Promise<boolean>
```

`syncMode($, json)` runs wherever the mod parses `switches.json` (session start and the 3-second poll), before any early return:

| Shared key | Stored (old) mode | Do |
| --- | --- | --- |
| valid value | any | apply it; delete the old store key |
| other value | any | apply the default |
| missing | saved | apply the saved one; write it to the shared key; keep the store key |
| missing | none | apply the default; write nothing |

The store key is deleted only once a later read shows the shared key, so a write lost to another mod retries within 3 seconds.

- "Apply" is what the mod's `setMode` does today minus saving, and only when the value changes.
- The command (or button) calls `writeSwitches` first and applies only if it returned true. If false it replies exactly: `Not saved: switches.json is not valid JSON. Fix or delete it, then try again.`
- Each mod's test world needs a `files` map behind `fs.exists`, `fs.read` and `fs.write` (several mock them as empty), and a `store.delete` mock. Without it a mode set by command reverts to the default on the next poll.

Every mod task (2 to 5) carries these five tests, with its own name and values:

1. `a key changed in switches.json applies within 3 seconds`: write the key, `await clock.advance(3000)`, assert the mod behaves in that mode.
2. `a saved mode moves to switches.json and survives`: stored old mode, start the session, assert the key holds it; advance 3000, assert the store key is gone.
3. `a lost write is retried`: as 2, but set the file to `{}` before advancing; after advancing the key is back.
4. `the command writes the shared key`: run it, assert `json['<mod>:mode']`, and that other keys in the file are untouched.
5. `a broken switches.json is left alone`: file `{oops`, run the command, assert the reply above and the file still `{oops`.

## Review Focus

- `switches.json` broken while the pane or a command writes: the file stays as it is, the person is told (Task 1 pane test, mod test 5).
- Two mods carrying saved modes over at the same session start, one write overwriting the other: both end up in the file (mod test 3).
- A hand-edited value such as `"context-distiller:mode": "turbo"`: the default is applied and lit (Task 1 pane test and mod test).
- An older installed copy that does not read the key: the pane keeps its plain On/Off button, not dead mode buttons (Task 1).
- A mod switched off while its mode is describe, then switched on from the pane: the describer is registered again (Task 5).

---

### Task 1: Mods pane and `context-distiller`

**Files:**
- Modify: `plugins/mods/hooks/register.tsx` (`Row`, `inspect`, `sigOf`, `renderRow`, press handlers, footer, `flip` / `flipHidden`)
- Modify: `plugins/context-distiller/hooks/register.tsx` (`readSwitch` ~L207, `setMode` ~L1372, the mode load in `session.start` ~L2584)
- Test: `plugins/mods/hooks/register.test.tsx`, `plugins/context-distiller/hooks/register.test.tsx`
- Versions: `mods` 0.8.0, `context-distiller` 0.8.0

**Interfaces (produces):**

```ts
type Modes = { values: readonly string[]; fallback: string }
const MODES_OF: Record<string, Modes> = {
  'context-distiller': { values: ['off', 'suggest', 'auto', 'safe'], fallback: 'suggest' },
  'search-distiller': { values: ['off', 'suggest', 'auto'], fallback: 'suggest' },
  'model-picker': { values: ['off', 'suggest', 'auto'], fallback: 'auto' },
  'effort-optimizer': { values: ['off', 'suggest', 'auto'], fallback: 'suggest' },
  'efficient-browser-use': { values: ['shrink', 'describe'], fallback: 'shrink' },
}
// Row gains: modes: Modes | null  (MODES_OF[name] only if the mod's source contains ':mode')
function litOf(json: Record<string, unknown>, name: string, modes: Modes): string  // 'off' or a value
```

- Button keys: `mode-<mod>-<choice>`, choices being `off` then the other values. The choice is the text after the last `-`.
- Label: `● Safe` when lit (green), `○ Auto` when not (dim).
- The choices are a wrapping row (`flexWrap="wrap"`, `columnGap={2}`) under the row's text at every width; a moded row has no On/Off button and reserves no button column.
- Press `off`: set `"<mod>": false`, leave the mode. Note: `<Title> is off in every chat.`
- Press a value: delete `"<mod>"`, set the mode key, one write. Note: `<Title>: <Label> in every chat.`
- A lit `off` counts as off in the header and dims the row.
- Footer: add `Modes apply to every chat too.`
- All pane writes, `flip` and `flipHidden` included, refuse a broken file: failure note contains `switches.json is not valid JSON`.

- [ ] **Step 1: Write the failing pane tests.** Build the fake mod as the test `finds new mods by itself` does, with `context-distiller` whose source contains `switches.json` and `:mode`. On both surfaces, and once with `bodyColumns: 40`:

```ts
expect(await v.find({ key: 'mode-context-distiller-safe' })).toBeDefined()
expect(await v.find({ key: 'toggle-context-distiller' })).toBeUndefined()
expect(await v.find({ text: '● Suggest' })).toBeDefined()
await v.press({ key: 'mode-context-distiller-auto' })
expect(read()).toEqual({ 'context-distiller:mode': 'auto' })
await v.press({ key: 'mode-context-distiller-off' })
expect(read()).toEqual({ 'context-distiller': false, 'context-distiller:mode': 'auto' })
expect(await v.find({ text: '● Off' })).toBeDefined()
await v.press({ key: 'mode-context-distiller-safe' })
expect(read()).toEqual({ 'context-distiller:mode': 'safe' })
```

Plus: `"context-distiller:mode": "turbo"` lights `● Suggest`; a copy without `:mode` in its source has `toggle-context-distiller` and no `mode-` key; with the file `{oops`, pressing a mode leaves it `{oops`.

- [ ] **Step 2: Run** `plugin test plugins/mods`. Expected: the new tests fail on the missing `mode-` keys.
- [ ] **Step 3: Implement the pane** to the interfaces above.
- [ ] **Step 4: Run** `plugin test plugins/mods` and `plugin validate plugins/mods`. Expected: pass.
- [ ] **Step 5: Write the failing `context-distiller` tests**: mod tests 1 to 5 (old store key `mode`, default `suggest`), plus `turbo` behaves as suggest. Change the existing test that asserts the store holds the mode so it asserts the file.
- [ ] **Step 6: Run** `plugin test plugins/context-distiller`. Expected: the new tests fail.
- [ ] **Step 7: Implement the shared mode pattern** in the mod. `on` still returns to suggest from off; `safe`, `keep` and the per-part keys are unchanged.
- [ ] **Step 8: Run** test and validate for both mods. Expected: pass.
- [ ] **Step 9: Versions, READMEs, commit** `mods 0.8.0, context-distiller 0.8.0: modes in the Mods pane`.

### Task 2: `search-distiller`

**Files:** `plugins/search-distiller/hooks/register.tsx` (`readSwitch` ~L160, `setMode` ~L1340, load ~L1466), `plugins/search-distiller/hooks/register.test.ts`. Version 0.7.0.

**Interfaces (consumes):** the pattern above. Values `off | suggest | auto`, default `suggest`, old store key `autoMode`.

- [ ] **Step 1:** Write mod tests 1 to 5; give the test world a `files` map. Run, expect failure.
- [ ] **Step 2:** Implement. Apply also clears the remembered allow state, as `setMode` does now. `readSwitch` returns early when the switch is unchanged, so `syncMode` goes before that. `on`, `mode`, `off` and the `deep_research` tool behave as today.
- [ ] **Step 3:** Run test and validate, expect pass. Version, README, commit.

### Task 3: `model-picker`

**Files:** `plugins/model-picker/hooks/model-picker.ts` (`loadMode` ~L106, `setMode` ~L117, `readSwitch` ~L137), `plugins/model-picker/hooks/model-picker.test.ts`. Version 0.8.0.

**Interfaces (consumes):** the pattern. Values `off | suggest | auto`, default `auto`, old store key `mode`.

- [ ] **Step 1:** Write mod tests 1 to 5; give the test world a `files` map. Run, expect failure.
- [ ] **Step 2:** Implement. `loadMode` becomes "read the file and `syncMode` once", so a subagent that starts before the first poll still gets the right mode. `routeMainEffort` is untouched.
- [ ] **Step 3:** Run test and validate, expect pass. Version, README, commit.

### Task 4: `effort-optimizer`

**Files:** `plugins/effort-optimizer/hooks/register.tsx` (`readSwitch` ~L78, load ~L401, command ~L496, the `auto` band button ~L549), `plugins/effort-optimizer/hooks/register.test.tsx`. Version 0.4.0.

**Interfaces (consumes):** the pattern. Values `off | suggest | auto`, default `suggest`.

- Old store: `enabled === false` means `off`; otherwise `mode`. Both are deleted once the shared key is seen.
- Apply `off`: `enabled = false`, drop the turn's level, clear `OVERRIDE` and the band. Apply `suggest` or `auto`: `enabled = true`, `mode = value`, `manual = false`, and save it under the store key `last`.
- `/effort-optimizer on` writes `last`, or `suggest` when there is none.

- [ ] **Step 1:** Write mod tests 1 to 5, plus: stored `enabled: false` moves as `off`; `auto`, `off`, `on` ends at `auto`; the band's `auto` button writes the key. Run, expect failure.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Run test and validate, expect pass. Version, README, commit.

### Task 5: `efficient-browser-use`

**Files:** `plugins/efficient-browser-use/hooks/register.ts` (`readSwitch` ~L103, load ~L570, command ~L777), `plugins/efficient-browser-use/hooks/pane.test.tsx` or a new `mode.test.ts`. Version 0.4.0.

**Interfaces (consumes):** the pattern. Values `shrink | describe`, default `shrink`, no `off`. Old mode: `mode` inside the store key `settings`; "delete the old store key" means saving `settings` without `mode` (`scale` and `min` stay).

- [ ] **Step 1:** Write mod tests 1 to 5, plus: mode describe with `"efficient-browser-use": false`, then the key removed, registers the describer. Run, expect failure.
- [ ] **Step 2:** Implement. Register the describer whenever the result of a read is "describe and on" and it was not before.
- [ ] **Step 3:** Run test and validate, expect pass. Version, README, commit.

### Task 6: `brain-dump` and `rule-saver`

**Files:** each mod's `hooks/register.tsx` and `hooks/register.test.tsx`. Versions 0.4.0 and 0.4.0.

**Interfaces (consumes):** `writeSwitches` as above. No mode key.

- The command flips `"<mod>": false` (off deletes nothing else, on deletes the key), reading the file at that moment. Replies stay the mods' current on and off texts; `<name> is off. Turn it on with /mods.` goes away.
- `isOn` and `enabled` follow the switch only.
- Old store: `enabled === false` with no key in the file writes `"<mod>": false`; the store key is deleted once a later read shows the switch.
- `/rule-saver folder` works whether the mod is on or off.

- [ ] **Step 1:** Write failing tests in each mod: the command turns off then on again and the file follows; removing the key from the file turns the mod back on within 3 seconds; a stored `enabled: false` moves to the file; a broken file gets the "Not saved" reply. Update the existing assertions that expect `Turn it on with /mods`. Run, expect failure.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Run test and validate for both, expect pass. Versions, READMEs, commit.
