# my-mods

My Claude Code mods, as one plugin marketplace called `my-mods`. Each mod works in the terminal and in the Claude desktop app.

## Install on a new machine

You need Claude Code installed, and Git signed in to GitHub, because this repo is private. On Windows, Git for Windows signs you in the first time it asks. On macOS or Linux, use `gh auth login` or an SSH key.

**Windows (PowerShell):**

```powershell
claude plugin marketplace add Razchik/claude-mods
& "$HOME\.claude\plugins\marketplaces\my-mods\install-all.ps1"
```

**macOS / Linux:**

```bash
claude plugin marketplace add Razchik/claude-mods
bash ~/.claude/plugins/marketplaces/my-mods/install-all.sh
```

Then restart Claude Code, or run `/reload-plugins` in an open chat.

The first line downloads the marketplace, and the second installs every mod in it except the optional ones (see the table). To include those too, add `-All` on Windows or `--all` on macOS and Linux.

You can run the script again at any time. It updates the marketplace, installs any new mods, and updates the ones you already have.

## Keep mods up to date

On a machine that already has them, run the same script again, or:

```
claude plugin marketplace update my-mods
claude plugin update <mod>@my-mods --scope user
```

## The mods

| Mod | What it does |
| --- | --- |
| `brain-dump` | Offers to turn a long, loose prompt into a four-part brief (the job, the why, the guardrails, what done means). It asks up to three questions about real gaps first. |
| `cache-manager` | Counts down above the prompt until the chat's prompt cache goes cold. When a big chat goes cold, it offers a handoff to a fresh chat. "Keep warm" pings the cache in the background. |
| `chat-inventory` | A side pane, "In this chat", listing the to-do list, connectors, context files and skills this chat used. |
| `context-bar-plus` | A context bar showing what fills the window, with 5-hour and weekly plan limits. It sits under the prompt in the terminal and above it in the desktop app. `/context-bar-plus` shows or hides it. |
| `efficient-browser-use` | Makes browser tasks cheaper: it shrinks the screenshots Claude takes, or has Haiku describe them in words. `/efficient-browser full` lets one full-size screenshot through. |
| `effort-optimizer` | Reads each prompt, picks the effort level it needs, and offers to switch to it. In auto mode it switches on its own. |
| `handoff` | At 250k tokens, offers Refresh: writes a handoff of the whole chat, then copies it or starts a new chat with it. |
| `hq` | A progress bar above the prompt that moves as each to-do item is done, and a side pane with one live card per subagent. |
| `mods` | `/mods` opens a pane that finds every mod on this computer, turns each one on or off in every chat, and opens the ones that have a side pane. |
| `reflect` | When you correct Claude, offers to save the fix as a lasting rule in CLAUDE.md or in a rules folder you choose. |
| `savings-proof` | `/savings` opens a pane showing the tokens the other mods saved, today and in this chat. |
| `screen-share` | `/screen-share` covers emails, phone numbers, money amounts and names with shaded bars on screen for recording, while Claude still reads the real data. |
| `input-router` *(optional)* | Haiku reads big files and connector results first, and Claude gets short notes plus a path to the full thing. |
| `model-router` *(optional)* | Haiku picks a cheaper model for subagent tasks when it is confident the task allows it. |
| `research-router` *(optional)* | Keeps web research out of the main chat: Haiku shortens big search results, and `/research-router` has a cheap worker read pages and return a short brief with sources. |
| `replay-theater` *(optional)* | Steps through the file edits Claude made in the last turn, one diff at a time. |

Mods marked *(optional)* are installed only with `-All` or `--all`.

## Renamed mods and commands

`helper-desk` is now `hq` and `cache-clock` is now `cache-manager`. `/helpers` is now `/hq` and `/cacheclock` is now `/cache-manager`; `/keepwarm` is unchanged. The install script removes the old copies, and your On/Off and Shown/Hidden choices move to the new names.

## Adding or changing a mod

1. Put the mod in `plugins/<name>/`, with its own `.claude-plugin/plugin.json`.
2. Add an entry for it to `.claude-plugin/marketplace.json`. The `source` is `./plugins/<name>`.
3. For a change, raise the `version` in both files. Claude only updates a mod when its version goes up.
4. Check it with `claude plugin validate plugins/<name>`, then commit and push.
5. On each machine, run the install script again to pick up the change.

## Where the mods came from

Most of these mods come from two packs, benai-mods and token-saving-mods. Where both packs had the same mod (cache-manager, which was cache-clock, handoff, mods), the newer version is used. `context-bar-plus` merges two community context bars: ContextLab's bar and layout, plus kakwok's plan limits. Neither of those repos has a licence file, so this repo is for personal use only.
