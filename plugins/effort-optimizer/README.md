# Effort Optimizer

Picks the effort level each prompt needs.

## Token use

One small Haiku request for each prompt you send, except short replies like "ok". The level it picks also changes what Claude spends: a higher effort uses more tokens.

## Your own setting wins

If you set the effort or the model yourself (`/effort`, `/model`, or the effort row in `/config`), the mod lets go of any level it was holding.

- **suggest** (the default): it keeps judging your later prompts and offers a Switch button; nothing changes unless you press it.
- **auto**: it gives up for the rest of the session. Type `/effort-optimizer on` (or `auto` or `suggest`) to hand the picking back. `/effort-optimizer` shows whether it is paused.
