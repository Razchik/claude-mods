# done-ping

Sends a notification when a long turn finishes or when Claude is waiting for your permission or your answer, so you can look away while it works.

This is partalemre's [done-ping](https://github.com/partalemre/MODZ/tree/main/mods/done-ping) (MIT, notice in `LICENSE`), as a readable source copy with Windows support added: a toast and sound through `powershell.exe`, and no ping while the terminal or app running the session is in front. Its tests run with `claude plugin test`. The interface is English unless `MODZ_LANG=tr` is set.

## What you see

Every ping has a title, the project name, and a short body of facts. It never carries code, a command or the text of a reply, so nothing sensitive leaks through it.

- **Turn finished** (main loop, not interrupted, ran at least the threshold): body such as `tests passed · 3 files`, with the test result first. The tests fact comes from a test command Claude ran in that turn. With neither fact, the body says how long it took (`took 1m 1s`).
- **Waiting for approval:** the tool and at most a file name or host (`Edit · app.ts`, `WebFetch · docs.example.com`). A command is never shown; it says `Bash command`.
- **Waiting for an answer:** the first question Claude asked you, without markdown or code.

Where a ping goes, in order:

1. In the desktop app, Claude's own notification (with the Claude icon), when the app allows it without a prompt. If the app reports that you are present, nothing is shown.
2. If the app this session runs in (Claude, Terminal, Windows Terminal, iTerm, Ghostty) is the frontmost app, no banner is shown. On Windows the mod asks PowerShell whether the foreground window belongs to the session's own terminal or app.
3. On Windows, a toast and the sound, both from one `powershell.exe` run. The title, project and facts are passed as environment values, never written into the script, so quotes or `$()` in a project name show literally. If PowerShell fails, step 5 applies.
4. On macOS, `terminal-notifier`, if you already have it installed in `/opt/homebrew/bin` or `/usr/local/bin`. Nothing is installed for you.
5. On macOS, a banner through `osascript`, with the sound you chose. Not in the desktop app: macOS files that banner under Script Editor, and clicking it opens Script Editor.
6. If no banner could be shown, a one-line notice above the prompt: a bell tile (green when done, red if the turn's tests failed, amber when waiting), the title, then the facts. It clears itself after 20 seconds or when you send the next prompt. A live notice from session-budget or test-badge takes that line first.

In the desktop app no waiting ping is sent: the app already notifies when a session needs your approval or answer. One waiting ping is sent per 15-second burst, and any two pings are at least 10 seconds apart.

## Other sessions waiting on you

Outside the desktop app, a line above the prompt names each other Claude Code session on this computer that waits for your approval or answer (`! web-shop · Waiting for approval`), up to three, then `and 2 more chats`. ✕ puts them away until that wait ends. Every 4 seconds it reads only the status files Claude Code keeps in `~/.claude/sessions` (or under `CLAUDE_CONFIG_DIR`) and asks `ps` whether a waiting session still runs, since one that crashed leaves its file behind. A `claude -p` run is left out: its questions go to the program that started it. It sends nothing anywhere, follows `pingOnPermission` and `/done-ping`, and steps aside for this session's own notice. The desktop app's sidebar already marks waiting sessions, so nothing is read there. Adapted from the band in [Atoll92/agent-standup](https://github.com/Atoll92/agent-standup) (MIT).

## Sound packs

Off by default. Set `soundPack` to `chime`, `soft` or `retro` and each ping also plays one of the mod's own short sounds (under 1.2 seconds): one for a finished turn, another for Claude waiting on you. A pack replaces the banner's own sound, and it stays quiet whenever the banner does (while you are looking at the session). In the desktop app the pack plays beside Claude's own notification: if macOS also gives that notification a sound you hear both, so turn one of them off (the notification's sound in macOS, or `soundPack`). Where the host has no player (a Linux or Windows terminal) nothing plays and nothing is shown; the debug log says why.

The sounds are synthesized from plain sine and triangle tones by `tools/sounds/make.py` in this repository, with no samples from anywhere else. They are this repository's own work under its MIT licence. Run `python3 -I tools/sounds/make.py` to make them again; the output is the same every time.

## Commands

- `/done-ping` turns the ping on or off (remembered).
- `/done-ping 90`, `/done-ping 2m` or `/done-ping 3min` sets the threshold (remembered).
- `/done-ping test` sends a sample ping, ignoring the focus rule.

## Settings

| Option | Default | Meaning |
|---|---|---|
| `thresholdSeconds` | `60` | A finished turn pings only when it ran at least this long. |
| `pingOnPermission` | `true` | Also ping when Claude asks for permission or asks you a question, and show other sessions that wait on you. |
| `sound` | `Glass` | The banner's sound: a macOS system sound name (Glass, Hero, Ping, Purr, Submarine, Funk, Pop), a path to a sound file, or `none`. A sound pack replaces it. |
| `soundPack` | `off` | `chime`, `soft` or `retro` plays the mod's own sounds, one for done and one for waiting. |
| `quietWhenFocused` | `true` | Skip the banner while the app this session runs in is the frontmost app. |
| `appNotification` | `true` | In the desktop app, use Claude's own notification when it is available without a prompt. |

Set `MODZ_THEME=light` or `MODZ_THEME=dark` in the `env` block of `~/.claude/settings.json` to pin the theme of the notice line.

## Limits

- `osascript` banners carry the Script Editor icon, and macOS may ask you to allow its notifications the first time. `terminal-notifier` or the desktop app's own notification show the right icon.
- If `terminal-notifier` is installed but its notifications are off in System Settings, it fails and the desktop app shows the line above the prompt instead.
- Another session's tab in the same app counts as "looking at the session".
- In auto mode a classifier can settle a permission ask without showing you a dialog, so a waiting ping can occasionally fire with nothing visible to answer.
- Outside the desktop app the banner is macOS only.

Uses no model tokens.

## Language

The interface is English. Set `MODZ_LANG=tr` in the `env` block of `~/.claude/settings.json` for Turkish.
