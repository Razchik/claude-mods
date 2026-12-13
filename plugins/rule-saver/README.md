# Rule Saver

Offers to save your corrections as lasting rules.

## On and off

`/rule-saver` turns the offers off, and on again. It is the same switch as the Rule Saver row in `/mods`, so either one works, and it holds for every chat. `/rule-saver folder` and `/rule-saver-undo` work while it is off.

## Token use

When a message of yours looks like a correction, a small classifier request checks it. If it is one, a Sonnet request drafts the rule. Other messages use no tokens.
