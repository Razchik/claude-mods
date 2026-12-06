# Mod upgrades: task tracker

This file is the memory of the work. Each task is run in a fresh chat (the user runs `/clear` between tasks), so everything a task needs is here, in `2026-12-06-mod-upgrades.md` (the full plan), or in the repo. Do not rely on chat history.

Repo: `C:\Users\Ilayr\claude-mods`, branch `mod-upgrades` (from GitHub `main` 080852b). Nothing is pushed.

## How to work (read before every task)

1. Do ONE task from the table below, the first one marked `todo` unless the user names another. Nothing else.
2. **No subagents** (no Agent tool, no review loops) unless the user asks. Work in this session. Earlier runs with agents burned the usage limit.
3. Spend little: read only the files the task names; use grep before reading anything big; never read a whole copied source tree; run only the focused mod's tests, not every mod's; one self-review of your own diff at the end; short replies.
4. Method: tests first when the task adds behaviour (see the task's test list), then implement, then `claude plugin validate plugins/<mod>` and `claude plugin test plugins/<mod>`.
   - `claude` is not on PATH. Bash: `c=$(cygpath -u "$CLAUDE_CODE_EXECPATH"); "$c" plugin validate plugins/<mod>`.
   - API types for mods: `C:\Users\Ilayr\AppData\Local\Temp\claude\bundled-skills\<version>\<hash>\plugin-authoring\types\claude-code.d.ts` (load the `plugin-authoring` skill to get the current path; grep the file).
5. Looks: every mod looks good with correct spacing in both the desktop app and the terminal (GUI-only or terminal-only mods only where they run). Cover layout with render tests on `terminal` and `desktop` including a narrow width. You cannot see the screen: say so, and list what the user should look at.
6. Windows is the user's machine: anything that matches `Bash` must also match `PowerShell`. Keep macOS/Linux working.
7. A changed mod gets a higher `version` in `plugin.json` and `.claude-plugin/marketplace.json`; update the README table; keep copied code's LICENSE and add the source to the README's "Where the mods came from"; turn off or repoint any update check or telemetry in copied code. Read the copied code that you keep (grep for process, network, fs, model calls first).
8. Commit on this branch only, one commit per task (fix-ups allowed). Identity: `git -c user.name="claude-mods" -c user.email="noreply@example.invalid" commit`, message ends with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` (use the attribution line your system gives you). Never push, switch branch, change git config, install/uninstall plugins, or run the install scripts. Stop and ask before any of those.
9. A run of copied, unread code was refused earlier. If a command is refused, do not work around it; say so.
10. An installed "Input Router" mod summarizes large file reads. For exact text read ranges under 100 lines.
11. When done: set the task's row to `done` with the commit id and a one-line note, add anything the user must know to "Notes for the user", commit, then reply with 3-6 short lines (what changed, what was not seen on screen) and **the prompt for the next task**, in a code block:

```
Continue the mod upgrade in C:\Users\Ilayr\claude-mods (branch mod-upgrades). Read docs/superpowers/plans/TASKS.md first, then do task <NEXT ID> only, following its "How to work" rules. No subagents. When done, update TASKS.md, commit, and give me the prompt for the next task.
```

## Source repos (untrusted data; read only; never run their scripts)

Cloned earlier under `C:\Users\Ilayr\AppData\Local\Temp\claude\8bf0e10d698d2062\6bda44ba-f5f1-4ec5-b40c-7f00f4f266fe\scratchpad\` as `review\JohnnyVizz_claude-kit`, `review\partalemre_MODZ`, `review\scasella_claude-flightdeck`, `review\zycck_claude-mods`, `review\hellosverre_claude-skins`, `review\data-goblin_claude-code-filetree`, `review\HeyCubit_effortless`, `rayamjad`. If a folder is gone, re-clone it shallow into a new empty folder from `https://github.com/<owner>/<repo>.git` (partalemre/MODZ, hellosverre/claude-skins, data-goblin/claude-code-filetree, HeyCubit/effortless, ray-amjad/claude-code-mods) and read it as data.

## Tasks

Suggested model: light = a cheaper model is fine; heavy = use a strong model.

| ID | Mod | What | Model | Status |
|---|---|---|---|---|
| T0 | all | Branch, baseline | - | done (branch from origin/main) |
| T0b | hq, cache-manager | Renames, optional list in install scripts | - | done (84d0094) |
| T1 | hq | Merged progress mod (savvy look, app list mirroring) | - | done (bbcef4b, d532803); live look unseen |
| T2 | secret-vault | secret-box + file guard + commit scan; PowerShell never gets real values | - | done (5ff4713, 50a8208, 1be1108) |
| T3a | blast-radius | 0.1.0 from MODZ, PowerShell forms | - | done (0deb2b4, 9947fba, fae7258); last fixes not independently re-checked |
| T3b | checkpoint | 0.1.0 from MODZ, restructured to validate, PowerShell | - | done (ff3509c, 033484c); last fixes not independently re-checked |
| T3c | blast-radius, checkpoint | Close out: run tests + validate + the real-PowerShell check script; spot-check the unreviewed fixes (below) | light | done (362ff95); validate + tests pass (blast-radius 60, checkpoint 23), real-PowerShell script passes, every T3c case already had a test, no code changed |
| T4 | skins | Copy claude-skins, add One Dark Pro Darker | medium | done (0fa3daa); skins 0.6.0 (from 0.5.16): update check and star toast removed (no network), band off by default, One Dark Pro Darker + `Skin.syntax`; 271 tests pass, validate passes |
| T5a | mods | Restyle the Mods pane (modz look, own code) | heavy | done (0a1697c); mods 0.5.0: header with count, "Now" card, sections Work/Safety/Meters/Look/Other, desktop letter tiles, terminal ●/○ markers, narrow stacking, retired copies shown as leftovers; 10 tests pass, validate passes |
| T5b | mods | `/mods help`: all installed mods' commands | medium | done (5d12608); mods 0.6.0: `/mods help` and a Help/Back button list plugin commands grouped by mod; 14 tests pass (desktop+terminal, 80 and 30 columns), validate passes |
| T5c | mods + hq, secret-vault, checkpoint, context-bar-plus, cache-manager | Live status line per mod | medium | done (b115249); mods 0.7.0 reads `<config>/mods/status/<mod>.json` and shows the line under each row and in the Now card; hq 0.8.0, secret-vault 0.1.1, checkpoint 0.1.1, context-bar-plus 0.1.9, cache-manager 0.5.1 write it; mods tests 18 pass, hq 41, cache-manager 14, all six validate. The writers have no tests of their own |
| T5d | chat-inventory | Restyle, follow `mcp__hq__plan` and `update_plan` | medium | done (06635ad); chat-inventory 0.4.0: failed step shows ✗ in red, update_plan/wrap_up and hq plan feed To-do, progress bar, summary card; 32 tests pass |
| T6 | done-ping | From MODZ, Windows notification and sound | heavy | done (c8d3f9f); 0.2.0, readable source, PowerShell toast+sound via env values, focus check, 62 tests pass |
| T7a | filetree | data-goblin's original | light | todo |
| T7b | replay-theater + install scripts | MODZ's replay-theater 0.3.0; fix install scripts (below) | medium | todo |
| T8a | cache-manager | Cost shown before a cold send (from MODZ cache-tax) | light | todo |
| T8b | context-bar-plus | Pace marker on limits (from MODZ hud-pro) | light | todo |
| T8c | effort-optimizer | No judge call on short replies; cap effort near the usage limit (from effortless) | light | todo |
| T8d | handoff | Save notes before every compaction, no model call (from MODZ handoff) | light | todo |
| T8e | reflect | `/reflect-undo` (from MODZ reflect-mod) | light | todo |
| T10 | all | Final checks (below). Stops before install-from-branch, push and PR: ask the user | medium | todo |
| T9 | terminal-browser | Optional; blocked until the user says which terminal and machine they use (needs WSL, not installed here) | - | blocked |

### Task details (only what is not in the full plan)

Full plan sections for each task are in `2026-12-06-mod-upgrades.md`. Use the matching Task number there (T3c uses tasks 3; T5a-c use task 5; T7a-b use task 7; T8a-e use task 8).

- **T3c.** Run `claude plugin test` and `validate` for `plugins/blast-radius` and `plugins/checkpoint`. Read `plugins/checkpoint/tests/windows-scripts.check.mjs` to confirm it only writes to scratch folders under the OS temp dir, then run it with `node`. Confirm blast-radius's tests cover these (held unless noted): `& { Remove-Item src -Recurse -Force }`, `& ('Remove'+'-Item') src -Recurse -Force`, `Remove-Item -Path . -Recurse`, `gci *.tmp | % Delete`; and NOT held: `& { Get-ChildItem }`, `& { git status }`, `. { gci }`. Confirm checkpoint's tests cover a snapshot outside a git repo, undo not overwriting a file left out of the snapshot, and the `ForEach-Object -MemberName` write. If something is missing, add the test and fix. Do not start a larger review.
- **T4.** Source `review\hellosverre_claude-skins` (MIT). Audit every process, network, fs, model and tool hook call (the code is about 17k lines; do not read it all). Add `hooks/themes/one-dark-pro-darker.ts` and an optional `Skin.syntax` override applied over `roleColors` in `hooks/highlight.ts`. Colours (check against `C:\Users\Ilayr\.vscode\extensions\zhuangtongfa.material-theme-3.20.7\themes\OneDark-Pro-darker.json`): text `#abb2bf`, comment `#7f848e`, keyword `#c678dd`, string `#98c379`, number `#d19a66`, function `#61afef`, type `#e5c07b`, variable and property `#e06c75`, card surface `#1e2227`. The skin count test goes 16 to 17. `band` (usage meters) off by default. Turn off or repoint the update check (`LATEST_URL`). README: the terminal background comes from the terminal's colour scheme (One Dark Pro Darker `#23272e`).
- **T5a.** Layout only: header with count, sections (Work, Safety, Meters, Look, Other), a "Now" card, icon tiles on desktop, text layout in the terminal. Keep Open, Shown/Hidden, On/Off. Look at `C:\Users\Ilayr\AppData\Local\Temp\claude\8bf0e10d698d2062\6bda44ba-f5f1-4ec5-b40c-7f00f4f266fe\scratchpad\review\partalemre_MODZ\docs\img\panel.jpg` for the look; write own code. Also fix: the pane hides a still-running retired copy (`helper-desk`, `cache-clock`) — show it as a leftover.
- **T5b.** `/mods help` from `$.command.list()`, grouped by mod, with description, arguments, options; a Help button in the pane. Update the commands table in the plan if it changed.
- **T5c.** Each reporting mod publishes `{ detail: string, tone: 'idle'|'live'|'ok'|'warn'|'bad', at: number }`; the pane reads it. See `review\partalemre_MODZ\mods\hud-pro\hooks\hub.ts` for the idea.
- **T5d.** Also fix: chat-inventory reads a `failed` step as `pending`.
- **T6.** Source `review\partalemre_MODZ\mods\done-ping`. Its bundle needs replacing by readable source (validate it). Windows: notification and sound through `powershell.exe` with title and body passed as arguments or environment values, never spliced into script text; keep the macOS path and the in-app fallback line; quiet while the session's app is focused. The user must test it in a real Windows Terminal (list that for them).
- **T7a.** Source `review\data-goblin_claude-code-filetree`. Audit process/network/fs calls first. Check Windows paths with spaces. Desktop has no split preview or treemap: expected.
- **T7b.** MODZ replay-theater is Apache-2.0: keep the licence and add a notice of changes. Install scripts: a default run must still UPDATE an optional mod that is already installed (only skip installing it); if `claude plugin list` itself fails, do not install the new name; mention `--scope` in the manual uninstall message; README: manual-update steps for the two renames and note that a mod disabled in Claude's own settings comes back enabled under its new name. Never run the scripts; check them by reading and with a syntax check.
- **T8c.** First confirm by reading `plugins/effort-optimizer/hooks/register.tsx` that neither behaviour exists.
- **T10.** (1) Run validate and test on every plugin; compare with the baseline (brain-dump 0/10, cache-clock 2/10, chat-inventory 16/8, handoff 0/10, helper-desk 14/13, mods 0/10, reflect 4/8, screen-share 4/2 pass/fail at the start; hq, cache-manager, mods, handoff, chat-inventory were fixed in T0b). (2) Triage the deferred list below. (3) Check marketplace.json, README table, optional list and the commands table in the plan against the code. (4) Write the summary of what the user must look at on screen. (5) Stop and ask before: installing from the branch, pushing, opening a PR.

## Rulings made (provisional; the user can overturn)

- Work in place on branch `mod-upgrades`; no worktree.
- secret-vault: PowerShell never receives a real value (not in `restoreTools`, ignored even if configured; a PowerShell or Bash-to-pwsh command carrying a placeholder is denied with a reason). Scripts must read the key from `.env`, or use Bash.
- checkpoint: fail-open with a toast if a snapshot fails (the write still runs): it is a convenience net, not a guard.
- blast-radius: removed the once-per-session `gh api user` GitHub call. Kept the opt-in house-rules Haiku call (only when `.claude/house-rules.md` exists).
- Optional installs: input-router, model-router, research-router, replay-theater (and terminal-browser if added).
- hq sounds use `$.audio.play`: silent in Windows and Linux terminals.

## Deferred minor findings (triage in T10; fix if cheap)

- secret-vault: stale-tracking-ref gap after `git remote set-url`/differing pushurl; >2 MB untracked file blocks a commit with an unhelpful message; commits on no branch/tag skip the push scan; a quoted placeholder in a PowerShell command is denied; Bash-to-pwsh name hiding (`p=pw; ${p}sh`, base64, `pw\<newline>sh`, `pwsh-preview`); built git args (`('com'+'mit')`, `@a`, `Set-Alias`) skip the PowerShell commit scan (`powershell.js:326-334`); a diff line starting `++ ` is read as a header (`content.js:193`); `gh gist create` and `git commit -F file` are unscanned; Claude can write `switches.json` itself to turn a guard off.
- secret-vault, known gaps: Bash redirect can write a restored key to a code file; scripts run by an interpreter can commit or send keys; git aliases are not seen as commits; secret-box's two big test files (about 2,000 lines) were not ported.
- hq: `appList` is set before the teammate/bare check (`register.tsx` ~726); the plan tool description should say "skip if the app has its own list"; the crew button press is unguarded (`register.tsx` ~844); beside the app's own list the error state appears only if Claude calls `mcp__hq__plan` itself. Left out from savvy: planned-task rows, ru/he text, autoOpen, `/agents-info`; flightdeck extras skipped.
- blast-radius: nesting deeper than 4 fails open (`powershell.ts` ~240, 273, 228); `sc.exe` taken for the Set-Content alias; label always starts with `& ` for `. $cmd`; registry/Env writes (`Set-ItemProperty`, `Clear-Item`, `Set-Item`) and plain `Remove-Item HKCU:\...` not held; `gci | % { Remove-Item $_ }` not held; a literal+wildcard path measures a file twice; measuring scripts exit 0 on internal errors; a house-rules throw lets the command run; `git --output` is only caught in PowerShell, not Bash; plain `Remove-Item *.ts` / `cmd /c del *.ts` run (as Bash `rm *.ts` does).
- checkpoint: two snapshots per turn can race; the `.catch` path ignores `/checkpoint off`; success can be reported as failure if prune/saveMeta fails; refs in a real repo grow unbounded; `PS.write` uses wildcard `-Path`; `git add -A` exclusions are unchunked; MODZ's own test files were dropped; undo can change line endings with autocrlf; the comment "Fail closed" at `register.tsx:~146` is misleading.
- install scripts (T7b covers most): `/mods` hides a still-running retired copy (T5a).

## Notes for the user (collected as the work goes)

- The pane and bars have not been seen on screen by anyone: each task's render tests cover layout only. Please look at hq, secret-vault's box, blast-radius's card, checkpoint's pane, skins, the Mods pane and done-ping in both the desktop app and the terminal.
- Mods pane (T5a): not seen on screen, and I did not look at modz's `panel.jpg`; the layout follows the task text. Please check in desktop and terminal at a normal and a narrow pane width: the header count, the "Now" card (a summary plus the last action, not live mod status yet: that is T5c), spacing between sections and rows, the coloured letter tiles on desktop (the section decides the colour), the ●/○ markers in the terminal, buttons dropping under the text below 48 columns. Which section a mod is under is a fixed list in `register.tsx` (`SECTION_OF`); unknown mods go under Other. A still-running `helper-desk` or `cache-clock` shows as a yellow leftover with no switches.
- skins (T4): please check in desktop and terminal: `/skin one-dark-pro-darker` (keyword purple, string green, number orange, function blue, type yellow, variable red; cards `#1e2227`), and that a light theme still looks right. Set your terminal's colour scheme to One Dark Pro Darker (`#23272e`) for the background; skins does not draw it. Shell-output colouring (paths, numbers) on the desktop card still comes from the palette, not `syntax`. The usage band is now off: turn it on with `/skin band on`, or use context-bar-plus. The original's update check and star toast are gone. I took the property colour `#e06c75` from the task, though the theme file colours JSON keys `#abb2bf`. The validator warns that the plugin has no icon, as for the other mods.
- The PowerShell scan scripts of blast-radius and checkpoint were run against stubs and, for checkpoint, a real-PowerShell check script; blast-radius's measuring scripts were run in real `powershell.exe` only by a reviewer. T3c re-ran checkpoint's script on real `powershell.exe` (all pass; it writes only under a temp folder it makes and removes); blast-radius's measuring scripts still have no real-PowerShell run.
- Mods help (T5b): not seen on screen. `$.command.list()` gives only name, description and mod, so there are no arguments or options in the list. Check the Help button next to the "Mods" count, the Back button, and the two-column layout (wide) vs stacked (narrow) in desktop and terminal. Only plugin commands are listed, not built-ins.
- Live status (T5c): not seen on screen. Each of hq, secret-vault, checkpoint, context-bar-plus and cache-manager writes one line to `<config>/mods/status/<mod>.json`; the Mods pane shows it under that mod's name (coloured by tone) and the "Now" card lists up to four that are not idle. Look at it in desktop and terminal: send a prompt and watch cache-manager go "Turn running" then "Turn done"; with a to-do list, hq shows "2 of 5 steps done"; context-bar-plus shows "N% of context used"; checkpoint shows the last turn's file count; secret-vault shows "Watching..." and turns amber after it blocks a commit. A line older than 15 minutes is dropped. The `mods` mod writes none (the pane's own summary covers it). The writers are not covered by tests; a mod that is off may leave its last line until it goes stale.
- chat-inventory (T5d): not seen on screen. Look in desktop and terminal at a normal and a narrow pane (about 24 columns): the summary card on top (steps done, files used, connector calls; lines show only when non-zero), the text progress bar and percent in To-do (green; red when a step failed), the red ✗ and "N failed" line, and that long step text still wraps beside the mark. The bar is plain text on both surfaces, not hq's SVG bar. `update_plan` and `wrap_up` now feed the list, and a `failed` step is no longer read as pending. Its "Files used" counts files Claude read (same as the "Files read" row), not auto-loaded ones. The per-row "dim detail line" from the task text was not added: rows already carry a dim detail beside the name.
- done-ping (T6): not seen on screen. Please test in a real Windows Terminal with a turn over the threshold (`/done-ping 5` first): it should toast with a sound when you switch to another window, and stay silent while Windows Terminal is in front. Also try the Claude desktop app. The sound pack (`soundPack`) plays nothing in a Windows terminal; only the `sound` setting (Asterisk, Beep, Exclamation, Hand, Question, or a .wav path) plays there. The toast shows under the Windows PowerShell name and icon. If toasts do not appear, check Windows Focus assist / Do not disturb.
