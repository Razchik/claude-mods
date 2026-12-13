# Mod modes in the Mods pane: design

2026-12-13. Status: waiting for approval.

## Intent

In the Mods pane, see the current mode of every mod that has modes (or that it is off), and switch it there with one click, without typing the mod's command.

## Which mods

| Mod | Pane choices | Default | Saved today in the mod's store as |
| --- | --- | --- | --- |
| `context-distiller` | Off, Suggest, Auto, Safe | suggest | `mode` |
| `search-distiller` | Off, Suggest, Auto | suggest | `autoMode` |
| `model-picker` | Off, Suggest, Auto | auto | `mode` |
| `effort-optimizer` | Off, Suggest, Auto | suggest | `mode`, `enabled` |
| `efficient-browser-use` | Off, Shrink, Describe | shrink | `settings.mode` |

`brain-dump` and `rule-saver` have no modes but keep their own on/off (`enabled`) that the pane cannot see. That gets fixed here too.

## Goals

- Each mod above shows all its choices in its row, the current one marked.
- Clicking a choice switches it in every chat within about 3 seconds.
- The typed commands keep working, and the pane reflects what they set.
- The pane's On/Off never disagrees with a mod's own on/off.
- Saved modes survive the upgrade.

## Not included

- `context-distiller`'s per-part toggles (file, shell, connector).
- `cache-manager` keep-warm, `screen-share` covering, `efficient-browser-use` scale and min size, `skins` table modes, `checkpoint` colours.
- A different mode per chat.

## Approaches

1. **Shared key in `switches.json` (chosen).** Every mod already reads this file every 3 seconds and the pane already writes it. The pane can read the current mode, and a change reaches all chats with no transcript lines. Cost: each mod above changes where it keeps its mode, and mods start writing the file too.
2. **The pane runs the mod's command.** Smaller change, but it adds lines to the chat, waits until Claude is idle, reaches only this chat, and the pane still cannot read the current mode.
3. **`userConfig` fields, set through the settings menu.** Modes would also show in `/config`. Not verified that another mod may set them, or whether a change reloads the mod.

The user picked the look: all choices shown (over one button that cycles).

## The shared settings

In `<config>/mods/switches.json`:

- `"<mod>": false`: the mod is off (unchanged).
- `"<mod>:mode": "<value>"`: the mode. Missing or unrecognised means the default.

Writing rules, for the pane and every mod:

- Read the file again right before writing, change only your own keys, write it back.
- If the file exists and is not a JSON object, do not write. Say so instead. (Today the pane would overwrite a broken file with only its own change; fix that.)
- No lock. Two writes within milliseconds could lose one; accepted, since only a click or a typed command writes.

## The pane

For a mod with modes, the choices replace the On/Off button, on their own line under the description:

```
context-distiller
Summarizes big files and results
○ Off   ○ Suggest   ○ Auto   ● Safe
```

- Off is lit when the mod is switched off or its mode is `off`.
- Clicking **Off** does what the Off button does today: `"<mod>": false`. The mode is left as it was.
- Clicking any other choice removes `"<mod>": false` and sets `"<mod>:mode"`, in one write.
- The header count and the row's on/off marker treat a lit Off as off.
- Narrow pane: the choices wrap; none is cut off.
- Footer adds that a mode applies to every chat.
- Which choices each mod has is a fixed table in the `mods` mod. The row shows them only if that installed copy reads `:mode`; an older copy keeps the plain On/Off button.

## In each mod with modes

- At session start, and on the existing 3-second poll, read `"<mod>:mode"`.
- A change runs the same side effects the command runs today (clearing remembered answers, registering the describer, dropping an effort override).
- Anything in the mod that sets the mode (its command, or a button such as `effort-optimizer`'s "auto" in the band) writes the shared key, not the store. Words like `on` keep their current meaning.
- A typed `off` stays the lighter off it is today (the command and tools keep working). The pane lights Off for it.
- Once: if the shared key is missing and the store holds a saved mode, copy it to the shared key. From then on the shared key wins.
- `effort-optimizer`: its `enabled: false` becomes mode `off`. `/effort-optimizer on` returns to the last mode used.

## `brain-dump` and `rule-saver`

Their command flips `"<mod>": false` in `switches.json`, in both directions, so it can also turn the mod back on. Once: a stored `enabled: false` is copied to the switch.

## Errors

- A broken or unreadable `switches.json` changes nothing: mods keep their current mode and log it once; the pane shows its failure note.

## Done means

- `claude plugin validate` and `claude plugin test` pass for each changed mod.
- Tests: the pane shows the right lit choice and a click writes the right keys (terminal, desktop, narrow); each mod follows a changed key, its command writes it, and a saved mode carries over.
- Versions bumped in `plugin.json` and `marketplace.json`, READMEs updated.
- The user checks the look on screen; tests cannot see it.

## Order of work

One task per chat: (1) pane and `context-distiller`, (2) `search-distiller`, (3) `model-picker`, (4) `effort-optimizer`, (5) `efficient-browser-use`, (6) `brain-dump` and `rule-saver`.

## Left to the builder

Button styling and spacing, the exact footer wording, and how each mod's read and write helpers are laid out.
