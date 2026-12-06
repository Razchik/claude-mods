# Secret Vault

Keeps your API keys out of the chat transcript and out of your git history. Based on Ray Amjad's secret-box, with the content scan of Faik Emre Partal's secret-guard ported in (both MIT, see `LICENSE`).

- **request_secret**: Claude asks for a key, you paste it into a masked box, it is saved to `.env` (and `.gitignore`), and Claude gets a placeholder such as `[REDACTED-SECRET-1a2b3c4d]`.
- **Hidden output**: every key a tool prints, or you paste, reaches Claude as a placeholder.
- **Real values for local tools**: a placeholder becomes the real key as `Bash`, `Write` or `Edit` runs. A commit or publish keeps the placeholder. `PowerShell` never gets a real value, even if listed in `restoreTools`: a PowerShell command that carries a placeholder is refused, with the advice to read the key from `.env` inside the script or to use Bash. PowerShell output is still hidden, and its commits and pushes are still checked.
- **Files**: a key written into any file that is not `.env` is stopped. You can move it to `.env`, allow it once, or block it. With nobody to ask (a subagent, a headless run) it is refused.
- **Git**: staging `.env` is refused, and a commit or push (Bash or PowerShell) whose content or message holds a key or a `.env` file is refused. A push is checked against what its target remote lacks; a new remote, a URL, or one that can't be told gets every reachable commit checked (above 1000 commits it is refused). A file over 2,000,000 characters is refused rather than scanned in part.

Every guard fails closed: a check that fails refuses the call. Switched off in `/mods`, all of the above stops.
