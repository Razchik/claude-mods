# context-bar-plus

A Claude Code mod that draws the context window as a stacked bar **under the prompt** (terminal and desktop app), and shows your **5-hour and weekly plan limits** in the same header.

- **Header:** `◆ context`, then `5h ██░░░░ 23% ⏱2h05m · wk █░░░░░ 7% ⏱3d4h`, then tokens used, the window size, where autocompaction starts and the share used. The limits shrink to fit: bar and countdown, then countdown only, then percent only, then nothing on a very narrow window. Limit colours: blue, amber from 75%, red from 90%. Limits appear only on a subscription plan.
- **Bar and legend:** one coloured run per `/context` category, free space, and the autocompact buffer.
- **Animation:** the bar grows in, slides as the context changes, and dims during a compaction.
- `/context-bar-plus` hides or shows the bar.

Token counts are Claude Code's local estimates, so the mod sends no extra requests.

## Install

```
/plugin marketplace add Razchik/claude-mods
/plugin install context-bar-plus@my-mods
```

Uninstall or disable the original `context-bar` mods first, or you will see two bars.

## Credit

Based on [ContextLab/claude-context-bar](https://github.com/ContextLab/claude-context-bar) (Jeremy Manning): the bar, its style, its position and its animation. The plan-limit display follows the one in [kakwok/claude-mods](https://github.com/kakwok/claude-mods) `context-bar` (Martin Kwok). Neither upstream repository carries a licence file, so this copy is for personal use.
