# Mod Upgrades Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add, merge and restyle mods in `Razchik/claude-mods` as agreed on 2026-12-06.

**Architecture:** Each mod stays a standalone plugin under `plugins/<name>/` with an entry in `.claude-plugin/marketplace.json`. Merges keep the existing mod's name except the renames in Task 0b, which must carry settings over. Tasks are independent unless "Consumes" says otherwise.

**Tech Stack:** Claude Code mods (TypeScript/TSX hooks modules), `claude plugin validate`, `claude plugin test`, PowerShell and bash install scripts.

**Spec:** the decisions in this plan's tables; there is no separate spec file.

## Sources

| Short name | Repo | Licence |
|---|---|---|
| savvy | `JohnnyVizz/claude-kit` → `plugins/savvy-progress` | MIT |
| MODZ | `partalemre/MODZ` → `mods/<name>` | MIT; `blast-radius`, `replay-theater` Apache-2.0 |
| secret-box | `ray-amjad/claude-code-mods` → `plugins/secret-box` | MIT |
| skins | `hellosverre/claude-skins` | MIT |
| filetree | `data-goblin/claude-code-filetree` | MIT |
| flightdeck | `scasella/claude-flightdeck` | MIT |
| plan-progress | `zycck/claude-mods` | MIT |
| effortless | `HeyCubit/effortless` | MIT |
| terminal-browser | `zenbu-labs/terminal-browser` | MIT-style |

## Mod names

| New mod | What it is | Task |
|---|---|---|
| `secret-vault` | Secrets, with secret-guard's scanning merged in | 2 |
| `blast-radius` | Holds risky shell commands | 3 |
| `checkpoint` | Snapshot per turn, with undo | 3 |
| `skins` | claude-skins with One Dark Pro Darker (skin id `one-dark-pro-darker`) | 4 |
| `done-ping` | Notifications | 6 |
| `filetree` | File tree | 7 |
| `terminal-browser` | Optional, blocked | 9 |

Renamed: `helper-desk` → `hq` (shown as "HQ"), `cache-clock` → `cache-manager`. The new secrets mod, from `secret-box`, is `secret-vault`.

**Optional mods** (not installed unless `-All` / `--all`): `context-distiller`, `model-router`, `research-router`, `replay-theater`, `terminal-browser`.

Changed under the same name: `mods`, `replay-theater`, `context-bar-plus`, `effort-optimizer`, `handoff`, `reflect`.

## Commands by mod

Read from each mod's code on 2026-12-06. **Planned** marks commands that do not exist yet.

| Mod | Commands |
|---|---|
| `blast-radius` | none; works automatically |
| `brain-dump` | `/shape` on or off |
| `cache-manager` | `/cache-manager [hide\|demo\|auto]`, `/keepwarm [off]` |
| `chat-inventory` | `/inventory` |
| `checkpoint` | `/checkpoint [on\|off]`, `/checkpoints` (pane) |
| `context-bar-plus` | `/context-bar-plus` show or hide |
| `done-ping` | `/done-ping` on or off, `/done-ping <90\|2m\|3min>`, `/done-ping test` |
| `efficient-browser-use` | `/efficient-browser [pane\|full\|shrink\|describe\|scale <0.2-0.9>\|min <px>]` |
| `effort-optimizer` | `/effort-optimizer [auto\|suggest\|off\|on]` |
| `filetree` | `/filetree [path\|open\|keys]` |
| `handoff` | `/handoff`, `/refresh` |
| `hq` | `/hq` (opens the merged pane; no separate `/agents-info`) |
| `context-distiller` | `/context-distiller [full\|pane\|off <file\|connector>\|on <file\|connector>]` |
| `model-router` | `/model-router [pane]` |
| `mods` | `/mods`; **planned** `/mods help` |
| `reflect` | `/reflect [folder]`; **planned** `/reflect-undo` |
| `replay-theater` | `/replay`; after the swap `/replay [turns\|sessions]` |
| `research-router` | `/research-router [deep] <question> \| pane` |
| `savings-proof` | `/savings` |
| `screen-share` | `/screen-share [on\|off]` |
| `secret-vault` | none; Claude calls its `request_secret` tool |
| `skins` | `/skin`, `/skin <name>`, `/skin list`, `/skin help`, `/skin on\|off`, `/skin gallery`, `/skin pin\|unpin\|share`, `/skin copy [code]`, `/skin calm [off]`, `/skin tables on\|text\|off`, `/skin prompt left\|right\|plain`, `/skin words claude\|skin`, `/skin code skin\|accent`, `/skin icons unicode\|ascii` |
| `terminal-browser` | `/browser [url]` |

When a task adds or changes a command, update this table and check `/mods help` against it.

## Global Constraints

- Mods work in both the desktop app and the terminal. Exceptions: `skins` is wanted either way (it supports both); `terminal-browser` is terminal only.
- **Looks:** every mod looks good with correct spacing in the desktop app and the terminal. Single-surface mods only where they run. Passing validation does not count as this check.
- The user's machine is Windows: PowerShell is a first-class shell. Anything that watches `Bash` must also watch `PowerShell`. Keep macOS/Linux behaviour working.
- A changed mod gets a higher `version` in both `plugin.json` and `marketplace.json`.
- Keep each copied mod's `LICENSE` and add its source to the README's "Where the mods came from".
- Copied code is read in full before it is installed. Turn off or repoint any self-update or update check.
- `claude` is not on PATH here; in PowerShell use `& $env:CLAUDE_CODE_EXECPATH`. Below, `claude` means that.
- Work on a branch from up-to-date `origin/main`. The local `main` was 11 commits behind on 2026-12-06.

## Review Focus

1. A command run through PowerShell (`git commit`, `Remove-Item -Recurse -Force`) is guarded the same as its Bash form.
2. A narrow terminal (80 columns) or narrow desktop pane: nothing wraps badly, overlaps or loses its buttons.
3. Several mods drawing above the prompt at once: all stay visible and evenly spaced.
4. A guard mod that throws: the call is refused or output withheld, not silently allowed.
5. Existing saved settings (`~/.claude/mods/switches.json`, stored options) still apply after a merge.

## Standard checks (every task)

- [ ] Write the task's tests in `plugins/<name>/hooks/register.test.tsx` and see them fail.
- [ ] Implement.
- [ ] `claude plugin validate plugins/<name>` reports "Validation passed"; `claude plugin test plugins/<name>` passes.
- [ ] **Visual check** with `claude --plugin-dir plugins/<name>`: terminal at 80 and 160 columns, light and dark; desktop app with a narrow and a wide pane. Check alignment, spacing, truncation, and behaviour beside other bands. Save screenshots with the PR.
- [ ] Bump versions, update the README table, commit.

---

### Task 0: Branch and baseline

- [ ] `git pull --ff-only`, then `git switch -c mod-upgrades`.
- [ ] Run validate and test on every plugin; record existing failures so later ones are not confused with them.

### Task 0b: Renames and optional mods

- [ ] Rename `plugins/helper-desk` to `plugins/hq` and `plugins/cache-clock` to `plugins/cache-manager`: folder, `plugin.json`, `marketplace.json`, shown titles ("HQ", "Cache Manager"), state and store keys, tool names (`mcp__helper-desk__plan` becomes `mcp__hq__plan`), tests, README, and every other mod that refers to an old name.
- [ ] Rename the commands: `/cacheclock` to `/cache-manager`, `/helpers` to `/hq`. `/keepwarm` stays. Update every message, description and test that names an old command.
- [ ] Carry over `~/.claude/mods/switches.json` entries, stored values and options from the old names.
- [ ] Both install scripts: set the optional list to `context-distiller`, `model-router`, `research-router`, `replay-theater`; uninstall the old names so no mod runs twice.
- [ ] README: mark the optional mods.

**Tests:** a switch set to off under an old name is still off under the new one; a default install skips all optional mods; old and new copies are never installed together.

### Task 1: Merged progress mod (`hq`)

**Files:** `plugins/hq/hooks/register.tsx` (split drawing into `band.tsx` and `pane.tsx`), `types/index.d.ts`, tests.
**Take:** savvy's original bar and agents pane for the look; the old `helper-desk` to-do tracking.

- [ ] Draw savvy's bar above the prompt (SVG on desktop, text in terminal) fed by hq's plan.
- [ ] Replace the subagent cards with savvy's agents pane.
- [ ] Mirror `mcp__ccd_turn__update_plan` as well as `TodoWrite`, `TaskCreate`, `TaskUpdate`. Where the app has its own list, do not also ask Claude to keep a second one.
- [ ] From plan-steps: keep the plan after `/clear` and compaction.
- [ ] From plan-progress: "needs input" and "error" states, and sounds (switchable off).
- [ ] Optional, separate commit: flightdeck's subagent swimlanes and permission log.

**Tests:** `update_plan` with 1 of 3 done draws 1/3; the plan survives `session.compact`; a failed step shows the error state; the bar appears for an ordinary to-do list with no savvy worker.

### Task 2: Secrets (`secret-vault`, new)

**Files:** `plugins/secret-vault/` copied from the source `secret-box` and renamed.
**Take also:** secret-guard's content scanning. secret-guard is not installed separately.

- [ ] Copy, validate, read all source.
- [ ] Block keys written by `Write`, `Edit`, `MultiEdit`, `NotebookEdit` into non-`.env` files, offering to move them to `.env`.
- [ ] Scan staged changes on `git commit` and `git push`, not only `.env` file names.
- [ ] Apply the commit and publish checks to `PowerShell`. Only then add `PowerShell` to `restoreTools`.

**Tests:** a key in a `Write` to `src/a.ts` is blocked; PowerShell `git commit` with a staged key is refused; a PowerShell `git commit` or `gh` call never receives a real value; a throwing scan refuses the call.

### Task 3: `blast-radius` and `checkpoint` (new, from MODZ)

Both ship a built `hooks/bundle.js` and MODZ showed no build script.

- [ ] Point `hooks.json` at the readable source and confirm it validates and behaves like the bundle. If it does not, stop and report.
- [ ] Add `PowerShell` wherever `Bash` is matched, with PowerShell forms of risky commands (`Remove-Item -Recurse -Force`, `Set-Content` over a file, `git reset --hard`, force push) and of write detection.

**Tests:** each form above is held; `Get-ChildItem` is not; a PowerShell write takes a snapshot first.

### Task 4: `skins` with One Dark Pro Darker (new)

**Files:** `plugins/skins/`, new `hooks/themes/one-dark-pro-darker.ts`, `hooks/themes/index.ts`, `hooks/skin.ts`, `hooks/highlight.ts`, `tests/logic.test.ts`.
**Produces:** `Skin.syntax?: Partial<Record<Role, string>>`, merged over `roleColors(palette)`.

- [ ] Add the optional `syntax` override and the skin. Skin count test goes from 16 to 17.
- [ ] Colours: background reference `#23272e`, text `#abb2bf`, comment `#7f848e`, keyword `#c678dd`, string `#98c379`, number `#d19a66`, function `#61afef`, type `#e5c07b`, variable `#e06c75`, card surface `#1e2227`. Compare with the installed theme file `OneDark-Pro-darker.json` before finalising.
- [ ] Usage `band` part off by default (context-bar-plus covers it).
- [ ] Turn off or repoint the update check.
- [ ] README: the terminal background comes from the terminal's own colour scheme.

**Tests:** under this skin a keyword, string, function and variable get the colours above; other skins are unchanged.

### Task 5: Restyle the Mods pane and add command help (`mods`)

**Files:** `plugins/mods/hooks/register.tsx`, new `help.tsx`, tests.

- [ ] modz layout with our own code: header with count, sections (Work, Safety, Meters, Look, Other), "Now" card, icon tiles on desktop, text layout in terminal. Keep Open, Shown/Hidden, On/Off.
- [ ] `/mods help`: every installed mod's slash commands from `$.command.list()`, grouped by mod, with description, arguments and configurable options. A Help button in the pane opens it.
- [ ] Sub-commands that the list does not report come from an optional per-mod help entry.
- [ ] Second commit: live status line per mod. Each reporting mod publishes `{ detail: string, tone: 'idle'|'live'|'ok'|'warn'|'bad', at: number }`.

**Tests:** a newly registered command appears in help with no list edit; a mod with no status still gets a row; existing switches still apply.

### Task 5b: Restyle `chat-inventory`

**Files:** `plugins/chat-inventory/hooks/register.tsx`, tests.
**Consumes:** the `hq` tool name `mcp__hq__plan` (Task 0b), hq's progress bar and states (Task 1), the Mods pane's header, section markers, spacing and colours (Task 5). It stays its own pane and keeps `/inventory`.

- [ ] Feed the To-do section from `mcp__hq__plan` and `mcp__ccd_turn__update_plan` as well as `TodoWrite`, `TaskCreate`, `TaskUpdate`.
- [ ] Match the Mods pane's style.
- [ ] To-do section: the same progress bar and states as `hq`.
- [ ] Rows: icon, name, dim detail line, right-aligned count, for connectors, files and skills.
- [ ] Summary card on top: steps done, files used, connector calls.
- [ ] Terminal: the same layout in text; check narrow widths.

**Tests:** a `mcp__hq__plan` call and an `update_plan` call each fill the To-do section; it still works with `hq` off; the summary counts match the rows.

### Task 6: `done-ping` with Windows support (new, from MODZ)

- [ ] Use readable source as in Task 3.
- [ ] Windows notification and sound through `powershell.exe`; pass title and body as arguments or environment values, never spliced into script text.
- [ ] No ping while the terminal or app running the session is focused.
- [ ] Keep the macOS path and the in-app fallback line.
- [ ] Real check in Windows Terminal: pings when away, silent when focused.

**Tests:** on Windows the PowerShell notifier is chosen; a project name containing quotes or `$()` is shown literally; a failed notifier falls back to the in-app line.

### Task 7: `filetree` and `replay-theater`

- [ ] Add data-goblin's `filetree` (original, not MODZ's).
- [ ] Replace `replay-theater` with MODZ's, version 0.3.0, readable source as in Task 3, Apache-2.0 notice kept.
- [ ] Confirm both on Windows, including paths with spaces. Desktop filetree has no split preview or treemap; that is expected.

### Task 8: Borrowed features (one commit each)

| Mod | Add | From | Test |
|---|---|---|---|
| `cache-manager` | Cost shown before a cold send | MODZ cache-tax | a cold cache shows an estimate; a warm one does not |
| `context-bar-plus` | Pace marker on limits | MODZ hud-pro | halfway through a window marks 50% |
| `effort-optimizer` | No judge call on short replies like "ok"; cap effort near the usage limit (80%) | effortless | "ok" keeps the effort with no model call; at 80% the pick is capped at medium |
| `handoff` | Save notes before every compaction with no model call | MODZ handoff | `session.compact` writes the notes |
| `reflect` | `/reflect-undo` | MODZ reflect-mod | removes only the last rule it added |

A grep on 2026-12-06 found neither effort-optimizer behaviour; read the file to confirm first.

### Task 8f: Rename `input-router` to `context-distiller`, with two ask steps

Added 2026-12-07 at the user's request. One commit.

- [ ] Rename the mod folder, `plugin.json` name, `marketplace.json` entry, README table and section, install scripts' optional list, and the mentions in `mods`, `savings-proof` (README, register, types). Adapt every command: `/input-router ...` becomes `/context-distiller [full|pane|off <file|connector>|on <file|connector>]`. Bump the version. Uninstall the old name in the install scripts so both never run together.
- [ ] Step 1: before distilling a file, ask the user "Distill <file name>?" (yes/no), showing the file name. On no, the file is read as normal.
- [ ] Step 2, only after a yes: ask which model to use, `haiku` or `sonnet`, with `haiku` the default (the first option and what Enter picks).
- [ ] Tests: the question shows the file name; "no" skips distilling with no model call; "yes" asks for the model; the default choice is haiku; "sonnet" uses sonnet. Render tests on `terminal` and `desktop`, including a narrow width.

### Task 9: `terminal-browser` (optional, blocked)

Blocked until the user says which terminal and machine they use. On this PC it needs WSL (not installed) and an image-capable terminal.

- [ ] If wanted: add it, add it to the optional list in `install-all.ps1` and `install-all.sh`, and set telemetry off.

### Task 10: Release

- [ ] Run validate and test on every plugin.
- [ ] Install all from the branch and repeat the visual check with every mod on at once, on both surfaces.
- [ ] Open a pull request. Merge only when the user asks.
