# my-mods

A merged Claude Code marketplace of 15 mods.

- From benai-mods: brain-dump, cache-clock (0.4.0), chat-inventory, handoff (0.2.0), helper-desk, mods (0.4.0), reflect, replay-theater, screen-share
- From token-saving-mods: effort-optimizer, efficient-browser-use, input-router, model-router, research-router, savings-proof

Where both packs had the same mod (cache-clock, handoff, mods) the newer benai version is used.

## Quick install on another machine (PowerShell)

```
git clone https://github.com/<owner>/claude-mods.git
.\claude-mods\install-all.ps1 -Repo <owner>/claude-mods
```

(input-router and model-router are in the marketplace but not in this list; install them by hand if wanted.)

## Install on another machine

Put this folder in a GitHub repo (private is fine), then on the new machine, in Claude Code:

```
/plugin marketplace add <owner>/<repo>
/plugin install brain-dump@my-mods
/plugin install cache-clock@my-mods
/plugin install chat-inventory@my-mods
/plugin install efficient-browser-use@my-mods
/plugin install effort-optimizer@my-mods
/plugin install handoff@my-mods
/plugin install helper-desk@my-mods
/plugin install input-router@my-mods
/plugin install model-router@my-mods
/plugin install mods@my-mods
/plugin install reflect@my-mods
/plugin install replay-theater@my-mods
/plugin install research-router@my-mods
/plugin install savings-proof@my-mods
/plugin install screen-share@my-mods
/reload-plugins
```

Or from a shell, per plugin: `claude plugin install <name>@my-mods --scope user`.
