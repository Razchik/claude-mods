# my-mods

My Claude Code mods, as one plugin marketplace called `my-mods`. Each mod works in the terminal and in the Claude desktop app.

## Install

**You need:** [Claude Code](https://claude.com/claude-code) installed, and Git signed in to GitHub (this repo is private). On Windows, Git for Windows asks you to sign in the first time. On macOS or Linux, run `gh auth login` or set up an SSH key.

**1. Open a terminal and run the two lines for your system.**

Windows (PowerShell):

```powershell
claude plugin marketplace add Razchik/claude-mods
& "$HOME\.claude\plugins\marketplaces\my-mods\install-all.ps1"
```

macOS / Linux:

```bash
claude plugin marketplace add Razchik/claude-mods
bash ~/.claude/plugins/marketplaces/my-mods/install-all.sh
```

The first line downloads the mods. The second installs them.

**2. Restart Claude Code**, or type `/reload-plugins` in an open chat.

**3. Type `/mods`** to see everything that is installed and switch any mod on or off.

That is all. The script installs every mod except the ones marked *(optional)* in the table below. To get those too, add `-All` on Windows or `--all` on macOS and Linux.

### Install only one mod

```
claude plugin marketplace add Razchik/claude-mods
claude plugin install hq@my-mods --scope user
```

Replace `hq` with any mod name from the table.

### Update

Run the same script again. It updates the marketplace, installs new mods and updates the ones you have. By hand:

```
claude plugin marketplace update my-mods
claude plugin update <mod>@my-mods --scope user
```

### If something goes wrong

- `claude` not found: install Claude Code first, then open a new terminal.
- Download asks for a password or fails: sign in to GitHub (see "You need" above).
- A mod does not show up: restart Claude Code, then run `claude plugin list`.

## The mods

| Mod | What it does |
| --- | --- |
| `blast-radius` | Holds a Bash or PowerShell command that could lose your work (`rm -rf`, `Remove-Item -Recurse -Force`, `git reset --hard`, `git clean`, a force push, writing over a file) and shows above the prompt exactly what would be lost; you pick Run anyway or Keep my work. If a check fails, the command is held. On Windows it finds Git Bash itself, so `bash` need not be on the PATH. It also holds an edit to a file another chat just changed, and checks commands against your rules in `.claude/house-rules.md`. |
| `brain-dump` | Offers to turn a long, loose prompt into a four-part brief (the job, the why, the guardrails, what done means). It asks up to three questions about real gaps first. |
| `cache-manager` | Counts down above the prompt until the chat's prompt cache goes cold. When a big chat goes cold, it offers a handoff to a fresh chat and shows about what the next message will cost (an estimate, only when cold). "Keep warm" pings the cache in the background. |
| `chat-inventory` | A side pane, "In this chat", listing the to-do list (with a progress bar and failed steps; each step ticks as the call is made, and open steps close when a turn ends normally; fed by hq, the app list and Claude's list tools), a summary card, connectors, context files and skills this chat used. |
| `checkpoint` | Quietly saves a restore point before each turn's first file change, including a Bash or PowerShell command that may write. `/checkpoints` lists the turns and undoes one after you confirm. `/checkpoint off` stops it. |
| `context-bar-plus` | A context bar showing what fills the window, with 5-hour and weekly plan limits. It sits under the prompt in the terminal and above it in the desktop app. `/context-bar-plus` shows or hides it. The 5-hour and weekly bars go green, then yellow at 50%, orange at 75% and red at 90%. |
| `done-ping` | A notification when a long turn finishes or Claude waits on you: the desktop app's own, a Windows toast with a sound, or a macOS banner (project, what happened, short detail). It stays quiet while the terminal or app running the chat is in front. If no notification can show, a line above the prompt says it. `/done-ping` sets the shortest turn that pings. |
| `efficient-browser-use` | Makes browser tasks cheaper: it shrinks the screenshots Claude takes, or has Haiku describe them in words. `/efficient-browser full` lets one full-size screenshot through. |
| `filetree` | A file tree pane: git status, search (`s`, `i`, `q`), diffs (`d`), and a shimmer on the files Claude reads, writes and commits. On the desktop app there is no split preview or size treemap; the terminal has both. Image previews need Linux or macOS. |
| `effort-optimizer` | Reads each prompt, picks the effort level it needs, and offers to switch to it. In auto mode it switches on its own. A short reply like "ok" is not judged (no model call), and near the usage limit (80%) the pick is capped at medium. |
| `handoff` | At 250k tokens, offers Refresh: writes a handoff of the whole chat, then copies it or starts a new chat with it. Before every compaction it also saves plain notes (requests, files, links) to `~/.claude/handoffs/`, with no model call. |
| `hq` | Savvy's progress bar above the prompt for the chat's plan or to-do list (Claude's own list, TodoWrite, tasks, or the desktop app's plan). It turns amber when Claude waits on you and red when a step fails, keeps the plan through `/clear` and compaction, and plays a short sound for each (the `sounds` option turns them off; a Windows or Linux terminal plays nothing). `/hq` opens Savvy's agents pane: one crab per subagent, with model, context, estimated cost and time. |
| `mods` | `/mods` opens a pane that finds every mod on this computer and groups them under Work, Safety, Meters, Look and Other, with a count and a "Now" card on top. A mod that reports (hq, secret-vault, checkpoint, context-bar-plus, cache-manager) shows a live one-line status under its name, and the "Now" card lists the ones that are active or need you; a line older than 15 minutes is dropped. Each one turns on or off in every chat, and the ones with a side pane open from it. A retired copy that is still running is listed as a leftover; folders the plugin cache keeps after an uninstall are not running and are not listed. `/mods help` (or the Help button) lists every mod's slash commands with their descriptions. |
| `reflect` | When you correct Claude, offers to save the fix as a lasting rule in CLAUDE.md or in a rules folder you choose. `/reflect-undo` removes the last rule it added and nothing else. |
| `savings-proof` | `/savings` opens a pane showing the tokens the other mods saved, today and in this chat. |
| `secret-vault` | Keeps API keys out of the chat and out of git. Claude asks for a key through a masked box that saves it to `.env`, and only ever sees placeholders; keys a tool prints come back hidden. A key written into a file other than `.env` is stopped, with an offer to move it to `.env`. A commit or push (Bash or PowerShell) that would carry a key or a `.env` file is refused. |
| `screen-share` *(optional)* | `/screen-share` covers emails, phone numbers, money amounts and names with shaded bars on screen for recording, while Claude still reads the real data. |
| `skins` | Redraws Claude Code: tool rows with icons and timings, diff, table, code, Mermaid and shell cards, and seventeen skins you swap with `/skin`, including One Dark Pro Darker. No network calls; the usage band is off by default (context-bar-plus covers it). |
| `context-distiller` *(optional)* | Haiku reads big connector results first, and big files too once you answer "Distill <file>?" and pick haiku or sonnet. Claude gets short notes plus a path to the full thing. Was `input-router`. |
| `model-router` *(optional)* | Haiku picks a cheaper model for subagent tasks when it is confident the task allows it. |
| `research-router` *(optional)* | Keeps web research out of the main chat: Haiku shortens big search results, and `/research-router` has a cheap worker read pages and return a short brief with sources. |
| `replay-theater` *(optional)* | Steps through the file edits Claude made in the last turn, one diff at a time. `/replay turns` and `/replay sessions` go back through earlier turns and this project's past sessions. |

Mods marked *(optional)* are installed only with `-All` or `--all`. An optional mod you already installed is still updated by a normal run.

## Renamed mods and commands

`helper-desk` is now `hq` and `cache-clock` is now `cache-manager`. `/helpers` is now `/hq` and `/cacheclock` is now `/cache-manager`; `/keepwarm` is unchanged. The install script removes the old copies, and your On/Off and Shown/Hidden choices move to the new names. A mod you had switched off in Claude's own settings (`enabledPlugins`) comes back enabled under its new name; switch it off again.

To do it by hand, for each pair (`helper-desk` to `hq`, `cache-clock` to `cache-manager`):

```
claude plugin uninstall helper-desk@my-mods --scope user --keep-data
claude plugin install hq@my-mods --scope user
```

```
claude plugin uninstall cache-clock@my-mods --scope user --keep-data
claude plugin install cache-manager@my-mods --scope user
```

If the old copy was installed in a project, use `--scope project` (or `--scope local`) in the uninstall line. Then restart Claude Code or run `/reload-plugins`. Run `claude plugin list` to see where each is installed.

## Adding or changing a mod

1. Put the mod in `plugins/<name>/`, with its own `.claude-plugin/plugin.json`.
2. Add an entry for it to `.claude-plugin/marketplace.json`. The `source` is `./plugins/<name>`.
3. For a change, raise the `version` in both files. Claude only updates a mod when its version goes up.
4. Check it with `claude plugin validate plugins/<name>`, then commit and push.
5. On each machine, run the install script again to pick up the change.

## Where the mods came from

Most of these mods come from two packs, benai-mods and token-saving-mods. Where both packs had the same mod (cache-manager, which was cache-clock, handoff, mods), the newer version is used. `context-distiller` is `input-router` (benai-mods) renamed, with the two questions added. `context-bar-plus` merges two community context bars: ContextLab's bar and layout, plus kakwok's plan limits. Neither of those repos has a licence file, so this repo is for personal use only.

`hq` (which was helper-desk) also carries code from three MIT-licensed mods, with their notices in `plugins/hq/LICENSE`: the progress bar and the agents pane from johnnyvizz's [savvy-progress](https://github.com/johnnyvizz/claude-kit/tree/main/plugins/savvy-progress), keeping the plan through `/clear` and compaction from partalemre's [plan-steps](https://github.com/partalemre/MODZ/tree/main/mods/plan-steps), and the needs-input and error states and their sounds from zycck's [plan-progress](https://github.com/zycck/claude-mods/tree/main/plugins/plan-progress).

`secret-vault` is Ray Amjad's [secret-box](https://github.com/ray-amjad/claude-code-mods/tree/main/plugins/secret-box) (MIT), renamed, with the content scan of partalemre's [secret-guard](https://github.com/partalemre/MODZ/tree/main/mods/secret-guard) (MIT) ported in. Both notices are in `plugins/secret-vault/LICENSE`.

`blast-radius` is Blast Radius from Anthropic's [claude-code-playground](https://github.com/anthropics/claude-code-playground) (Apache-2.0), as adapted in partalemre's [MODZ](https://github.com/partalemre/MODZ/tree/main/mods/blast-radius), with PowerShell support added and its `gh api user` push check removed. The licence is in `plugins/blast-radius/LICENSE` and the changes are listed in `plugins/blast-radius/NOTICE`.

`done-ping` is partalemre's [done-ping](https://github.com/partalemre/MODZ/tree/main/mods/done-ping) (MIT), as readable source with a Windows toast and sound through `powershell.exe` added (text passed as environment values, never in the script) and a focus check that keeps it quiet while your terminal or app is in front. The licence is in `plugins/done-ping/LICENSE`.

`filetree` is Kurt Buhler's (data-goblin) [claude-code-filetree](https://github.com/data-goblin/claude-code-filetree) 0.9.3 (MIT), copied without its screenshots, videos, CI files and bundled type dumps. I read the process, file and network calls: it makes no network calls and has no update check or telemetry. It runs `git`, `find`, `grep`, `zoxide` and an open command on your files; on Windows it uses `powershell.exe` with the path passed as an environment value, and it writes your keybindings file only after you confirm with `/filetree keys`. The licence is in `plugins/filetree/LICENSE`.

`replay-theater` is Replay Theater from Anthropic's [claude-code-playground](https://github.com/anthropics/claude-code-playground) (Apache-2.0), as adapted in partalemre's [MODZ](https://github.com/partalemre/MODZ/tree/main/mods/replay-theater), as readable source, with Windows support for reading large conversations added (they were read through `dd`). The licence is in `plugins/replay-theater/LICENSE` and the changes are listed in `plugins/replay-theater/NOTICE`.

`cache-manager`'s cost estimate on a cold cache is the idea and price table of partalemre's [cache-tax](https://github.com/partalemre/MODZ/tree/main/mods/cache-tax) (MIT), as a small new `hooks/cost.ts`; cache-tax's guard that holds the send is not copied. The notice is in `plugins/cache-manager/LICENSE`.

`effort-optimizer`'s two guards (no judge call on a short reply, a cap at medium from 80% of the usage limit) are the idea of HeyCubit's [effortless](https://github.com/HeyCubit/effortless); the code is new, in `hooks/guard.ts`, and nothing is copied.

`checkpoint` is partalemre's [checkpoint](https://github.com/partalemre/MODZ/tree/main/mods/checkpoint) (MIT), with PowerShell support, Windows file jobs and the `/mods` switch added. The licence is in `plugins/checkpoint/LICENSE`.

`skins` is hellosverre's [claude-skins](https://github.com/hellosverre/claude-skins) (MIT) 0.5.16, with its update check and star toast removed, the usage band off by default, and the One Dark Pro Darker skin added. The licence is in `plugins/skins/LICENSE`. I read its process, network and file calls first: one network call (the update check, removed), three fixed system-theme probes, and reads of its own plugin folder. The bundled Mermaid layout code was checked the same way.
