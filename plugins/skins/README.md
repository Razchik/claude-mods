# skins

Skins for Claude Code: tool calls with icons and timings, edits as diff cards, tables, code and Mermaid charts as cards, and seventeen skins you can swap live with `/skins`. By hellosverre ([claude-skins](https://github.com/hellosverre/claude-skins), MIT), changed for this collection (see the end).

## Install

Install it from this collection (see the root README), then restart Claude Code. The **noir** skin is on; type `/skins` to change it.

## Use

`/skins help` lists every command in Claude Code; `/skins list` shows every skin and setting.

**Skins**

| Command | What it does |
|---|---|
| `/skins` | Settings: pick a skin with a live preview, toggle parts, repaint any colour |
| `/skins <name>` | Switch skin (names below) |
| `/skins list` | Every skin, yours included, and every setting |
| `/skins help` | Every command, in a table |
| `/skins off` · `on` | Back to Claude Code's own drawing, or skins back on |
| `/skins gallery` | Every element the skin draws, numbered, to point at |
| `/skins pin` · `unpin` · `share` | Give this folder its own look, drop it, or make it the default |
| `/skins copy` · `copy code` | Copy Claude's last reply, or just its last code block |
| `/skins calm` · `calm off` | No motion, one line per tool row, read-only output folded, failures always whole; `calm off` puts back what you had |

Built-in skins: `noir`, `tokyo-night`, `dracula`, `catppuccin`, `rose-pine`, `nord`, `gruvbox`,
`kanagawa`, `everforest`, `one-dark`, `one-dark-pro-darker`, `solarized`, `night-owl`, `ayu`, `github`, `mono`, `terminal`.

**Options**

| Command | What it does |
|---|---|
| `/skins tables on/text/off` | Tables as cards, as selectable text on the desktop, or Claude Code's own |
| `/skins prompt left/right/plain` | In the terminal, which side your prompt's outline sits on, or a plain leading marker. The outline is drawn in the skin's optional `border` colour, or `muted` where a skin does not set one. The desktop keeps Claude Code's own messages, with copy and rewind |
| `/skins words claude/skin` | Whose words the spinner and the turn footer show: Claude Code's own, or the skin's (the default) |
| `/skins code skin/accent` | How inline code reads: in the skin's own colour on its band (the default), or as an accent red word on the band, as Notion draws it |
| `/skins icons unicode/ascii` | The icon set, and ASCII-only diagrams in the terminal |

**Parts**, each switched with `/skins <part> on` or `off`:

| Part | What it does |
|---|---|
| `rail` | The coloured rail beside tool rows |
| `shimmer` | The band of light across the spinner word |
| `band` | The usage meters above the prompt; off by default here (usage-bar draws the same meters) |
| `countdown` | Time left on each limit in the band |
| `compact` | The Compact button in the band, with a nudge from 70% context (on by default) |
| `clip` | Trim Claude Code's own shell output to its head and tail |
| `markdown` | Alerts and task lists drawn |
| `quiet` | Reads, searches and read-only commands folded to one row |
| `charts` | Mermaid fences as charts |
| `math` | Math typeset |
| `commands` | Slash-command output as tables and cards |
| `shell` | Shell output as a card |
| `highlight` | Code blocks highlighted in the skin's colours |
| `hints` | Tell Claude that charts draw here |
| `links` | URLs and paths as links |
| `copy` | Copy buttons on cards |
| `fold` | Long blocks fold behind `▾ N more` |
| `expand` | Every run of reads and searches open, instead of the one line `Read 3 · Search 2 ▸`; off by default |

**Design one with Claude.** Ask "make me a skin that feels like a sunset". skins gives Claude a
`design` tool, so it builds the skin and applies it while you watch. Repainting a built-in skin saves
it as your own `my-<skin>`. Choices are remembered across sessions.

## One Dark Pro Darker

`/skins one-dark-pro-darker` takes the code colours of the One Dark Pro Darker editor theme: text `#abb2bf`, comments `#7f848e`, keywords `#c678dd`, strings `#98c379`, numbers `#d19a66`, functions `#61afef`, types `#e5c07b`, variables and properties `#e06c75`, cards on `#1e2227`. A skin can carry its own `syntax` colours for code; they win over the ones taken from its palette, and apply on a dark background only (on a light one, and in the terminal's own colours, the palette is used).

The terminal's background is not drawn by skins. It comes from the terminal's colour scheme: choose One Dark Pro Darker there (its background is `#23272e`) to match.

## What it redraws

| Part | Desktop app | Terminal |
|---|---|---|
| Tool calls | Icon per kind, spinner while running, lines changed, time taken. `▸` opens the row: the call's input in full and its answer (a read's text with line numbers, a search's matches, the shell card, the diff); a failed call opens by itself | A node on the turn's rail, with the same `▸` |
| Edits | Diff card with `+N −M` and numbered lines | Claude Code's own diff |
| Shell commands | Terminal card with status, stderr apart, long output folded; paths, numbers and error, warning and pass words coloured | Card with the command, the output coloured the same way, `✓` or `✗ exit N`, stderr in red under its own label, each stream folded to 8 + 4 lines (`/skins shell off` for Claude Code's own) |
| Quiet output (off by default) | Reads, searches and read-only commands fold to one row; a failure keeps its error line | The same |
| Tables | Card with header rule, zebra rows, colour swatches | Cell grid with a header band |
| Charts | ` ```mermaid ` as a card: flowchart, xy, pie, gantt, timeline, journey, kanban, mindmap, quadrant, radar, sankey, gitGraph, treemap, packet, block, architecture, C4 | The same seventeen drawn in cells, ASCII with `/skins icons ascii` |
| Math | `$$…$$`, `\[…\]` and ` ```math ` as a typeset card: fractions, roots, sums and integrals with limits, matrices, aligned lines; `$…$` inline turns into Unicode | Fractions and limits stacked in cells, inline `$…$` as Unicode |
| Command output | `/cost`, `/context` and plugin output: tables, code and `key: value` runs as cards | The same as cell grids |
| Alerts and task lists | `> [!NOTE]` as a titled box, `- [ ]` with ticks and a done count | The same |
| Code blocks | Card with language, line numbers, highlighting; shell blocks keep the Run button | Framed, the language on the frame, highlighted in the skin's colours: TS/JS, JSON, shells, PowerShell, Python, Rust, Go, C/C++, C#, F#, Java, YAML, TOML, HTML/XML, CSS, SQL, diff, Markdown, Lua (`/skins highlight off` for Claude Code's own) |
| Spinner | Animated icon per phase | The skin's word with a band of light |
| Above the prompt | Context and plan-limit rings, Compact button, nudge at 70% | Block meters, same button |
| Your prompts | Claude Code's own, so copy, rewind and selection stay | Rounded outline, or a plain marker |
| Links and files | URLs are the app's own links; tool rows colour files this turn created (`ok`) or edited (`warn`) | URLs in prose are OSC 8 links where the terminal draws them (`FORCE_HYPERLINK=1` or `0` overrides the check), plain text elsewhere; paths with `:line`, numbers and versions coloured, this turn's files in `ok` or `warn` in rows and prose |
| Diff fences | ` ```diff ` as the diff card, with Copy and `new only` (the code after the change) | Numbered old and new lines, the `+` and `-` in the skin's colours and the code highlighted in the language its `+++` path or a ` ```diff-fsharp ` tag names, the same two copies |
| Side by side | Two or more tables or charts in a row share it when each gets 75 columns; stack otherwise | Tables and diagrams in a row sit side by side while their natural widths fit; stack otherwise |
| Long blocks | Code cards past 24 lines cut there, with `▾ N more` | Code past 24 lines, tables past 14 rows and shell output past 8 + 4 lines fold behind `▾ N more` / `▴ less` |

Every card has a Copy button (tables also `as text`, the table as drawn; a reply of several blocks ends in `copy reply`) and animates once, on first draw, respecting reduced motion. Only the
drawing changes: the stored conversation and what the model reads are untouched. Agents, plan mode
and the permission prompt keep Claude Code's own drawing.

**Chart hints.** While charts are on, Claude gets a short model-only note (about 130 tokens, estimated from its 458 characters) saying ` ```mermaid ` fences draw here, so it reaches for a chart when one reads better. Never for headless `claude -p` runs. `/skins hints off` drops it and keeps charts drawing.

**Light and dark.** Every skin has both and follows Claude Code's theme. On `auto` it follows your
terminal (`COLORFGBG`) or the system. Force one with `SKINS_THEME=light` or `SKINS_THEME=dark`.

**Your terminal's colours.** The `terminal` skin paints the terminal in its own 16-colour palette
(`ansi256(0)` to `ansi256(15)`), so it follows whatever theme the terminal has, light or dark. Body
text and table bands use Claude Code's own theme colours; pick an ANSI theme in `/config` to have
those follow the terminal too. The desktop app has no terminal palette and draws it as `noir`.

## For other mods

skins adds `$.skins.markdown` to `$`. It draws markdown the way skins draws a reply, in the person's skin. It answers a tree, or `undefined` when skins is off or the text holds nothing it draws, and throws on a malformed argument. It draws no copy or fold controls, because a press cannot cross from one mod's tree to another's. List `skins` under `dependencies` in your `plugin.json` and Claude Code lays its types into your `.claude-plugin/types/`.

```tsx
let drawn
try {
  drawn = await $.skins.markdown({ surface: e.surface, text, columns: e.props.bodyColumns })
} catch {}
return drawn ?? <Markdown text={text} />
```
## What changed from the original

- The daily update check (a GET of the original repo's `plugin.json`) and the one-time "star on GitHub" toast are removed. skins makes no network request.
- The usage `band` is off by default.
- New skin `one-dark-pro-darker`, and the optional `Skin.syntax` override behind it.
- Left out: the original's marketing images, docs, CI files, benchmark and roadmap.

## What it reads

The session directory, your context and plan usage, the theme setting and `SKINS_THEME` / `COLORFGBG`. Its settings live in the mod store. On `auto` it asks the OS for light or dark mode (`defaults` on macOS, `reg query` on Windows, `gsettings` on GNOME), with fixed arguments and nothing sent. It compacts or copies only when you press the button.

## Vendored code

Terminal diagrams are laid out by [beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid) (MIT), bundled into `hooks/vendor/mermaid-ascii.js` with its licence in the header; the build script is `scripts/vendor/build.mjs`. The bundle was checked for process, network and file calls (none).

## License

MIT, from hellosverre. See `LICENSE`.
