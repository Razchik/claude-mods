# Cache Manager

Shows when the prompt cache goes cold, and can keep it warm.

## Token use

Uses tokens only while Keep warm is on. Each ping re-reads the whole chat from cache on the chat's own model, so a big chat costs more per ping. The countdown itself is free.

Pings repeat, one about 45 seconds before the cache would go cold, until you send a message, turn it off, hide or disable the mod, or it reaches 2 hours, 30 pings or 3 failures in a row.
