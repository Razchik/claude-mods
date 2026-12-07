# Handoff

Moves a long chat into a fresh one with a written summary.

## Token use

Writing a handoff (Refresh or `/handoff`) re-reads the whole chat on the chat's own model. The notes saved before a compaction use no tokens. It also adds one tool to Claude's context.
