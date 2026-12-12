# my-mods

My Claude Code mods, as one plugin marketplace called `my-mods`. They work in the terminal and in the Claude desktop app.

## Install

You need [Claude Code](https://claude.com/claude-code) and Git signed in to GitHub (this repo is private).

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

Then restart Claude Code or type `/reload-plugins`, and type `/mods` to switch mods on or off.

- **Optional mods** are skipped unless you add `-All` (Windows) or `--all`.
- **Only one mod:** `claude plugin install <mod>@my-mods --scope user`
- **Update:** run the install script again. It also handles renamed mods (see below).
- **A mod is missing:** restart Claude Code, then check `claude plugin list`.

## The mods

"Tokens" is the model a mod calls on your own account. A dash means none.

| Mod | What it does | Command | Tokens |
| --- | --- | --- | --- |
| `brain-dump` | Turns a long, loose prompt into a clear brief. | `/brain-dump` | Sonnet, if you accept |
| `cache-manager` | Counts down until the prompt cache goes cold, and can keep it warm. | `/cache-manager`, `/keepwarm` | Chat's model, keep-warm only |
| `checkpoint` | Saves a restore point before files change, so you can undo a turn. | `/checkpoint`, `/checkpoints` | - |
| `command-guard` | Holds commands that could lose your work and shows what would be lost. | | Haiku, only with house rules |
| `done-ping` | Notifies you when a long turn finishes or Claude needs you. | `/done-ping` | - |
| `efficient-browser-use` | Shrinks browser screenshots. A pane shows a captioned card for each, with a small copy you can enlarge. | `/efficient-browser-use` | Haiku, `describe` mode only |
| `effort-optimizer` | Picks the effort level each prompt needs. | `/effort-optimizer` | Haiku, each prompt |
| `filetree` | A file tree with git status, search and diffs. | `/filetree` | - |
| `handoff` | Moves a long chat into a fresh one with a written summary. | `/handoff`, `/refresh` | Chat's model, per handoff |
| `mods` | The pane that switches mods on and off. | `/mods` | - |
| `overview` | A progress bar above the prompt for the current plan, and a pane listing the to-dos, connectors, files and skills this chat used. | `/overview` | - |
| `rule-saver` | Saves your corrections as lasting rules. | `/rule-saver`, `/rule-saver-undo` | Small classifier, then Sonnet |
| `savings-proof` | Shows the tokens your mods saved. | `/savings-proof` | - |
| `secret-vault` | Lets Claude use your API keys without seeing them, and blocks committing them. | | - |
| `skins` | Themes and cleaner cards for tool output. | `/skins` | - |
| `subagents` | A pane of the subagents in this chat: what each one is doing, its tokens and cost. | `/subagents` | - |
| `usage-bar` | Shows what fills the context window, and your plan limits. | `/usage-bar` | - |
| `context-distiller` *(optional)* | Summarizes big files, command output and connector results. Asks first for files and commands. | `/context-distiller` | Haiku or Sonnet |
| `model-picker` *(optional)* | Picks the model each subagent runs on. | `/model-picker` | Haiku, per subagent |
| `replay-theater` *(optional)* | Steps through the file edits Claude made. | `/replay-theater` | Haiku, rarely |
| `screen-share` *(optional)* | Covers private details on screen while you record. | `/screen-share` | - |
| `search-distiller` *(optional)* | Shortens big web searches (asks first) and researches questions. | `/search-distiller` | Haiku; deep research adds subagents |

Each mod's folder has more detail.

## Renamed mods

The install script removes a mod's old name before it installs the new one, and moves your On/Off and Shown/Hidden choices from `/mods` to the new name.

| Old name | New name |
| --- | --- |
| `task-progress` (and before it `hq`, `helper-desk`) | `subagents` |
| `chat-inventory` | `overview` |

Without the script: `claude plugin uninstall <old>@my-mods --scope user` (add `--scope project` or `--scope local` if you installed it there), then `claude plugin install <new>@my-mods --scope user`. Restart Claude Code or type `/reload-plugins`.

A mod you switched off in Claude's own plugin settings comes back switched on under its new name. Turn it off again there, or in `/mods`.

## Changing a mod

1. Edit it in `plugins/<name>/`. A new mod also needs an entry in `.claude-plugin/marketplace.json`.
2. Raise `version` in both `plugin.json` and the marketplace entry, or Claude will not update it.
3. Check with `claude plugin validate plugins/<name>` and `claude plugin test plugins/<name>`.
4. Commit, push, and run the install script.

For personal use only. Licences are in the mod folders.
