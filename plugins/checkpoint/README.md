# checkpoint

Quietly saves a restore point of your project before Claude's first file change in each turn, so you can undo any turn.

## What you see

`/checkpoints` opens a pane listing the turns, newest first. Each row shows:

- the first line of your prompt and how long ago the point was saved
- how many files the turn touched
- a letter chip for each kind of tool it used

Turns an undo went back past are struck through.

**Undo** on a row opens a confirm card. It shows how many files will be restored and how many new files removed, with added and removed lines per file. **Restore files** (`r`) goes back to before that turn; **Cancel** (`c`) has the focus. After an undo, **Redo** brings the files back as they were. Undoing an older turn also rolls back every later turn.

In the desktop app the pane is drawn as pictures; in the terminal it is text.

## Commands

| Command | Effect |
|---|---|
| `/checkpoint [on\|off]` | Turns snapshots on or off. A toast confirms, and the choice is kept across sessions. |
| `/checkpoints` | Opens the restore points pane. |

`/mods` can also turn it off in every chat (`"checkpoint": false` in `~/.claude/mods/switches.json`). While it is off, no restore point is taken before a file change; the pane and its undo still work for the points already saved. A missing or broken `switches.json` leaves it on.

## When a snapshot is taken

After each prompt, the first change of the turn waits for one snapshot. A change is any of these:

- a `Write`, `Edit`, `MultiEdit` or `NotebookEdit` call
- a Bash command that may write
- a PowerShell command that may write (`Set-Content`, `>`, `Remove-Item`, `npm install`, …)

Plain reads (`ls`, `cat`, `git status`, `Get-ChildItem`, `Get-Content`, `Select-String`, …) take none. A command it can't read counts as a change, so the snapshot comes first. Changes made at the same time wait for the same snapshot.

If a snapshot fails, a toast says so and the change goes ahead without a restore point. The reason goes to the debug log.

## How it works

- In a git repo, the work tree goes into a private index and is committed under `refs/checkpoints/<folder>/<session>/<time>`. Your branch, `HEAD`, staging area and stash are never touched. A normal `git push` leaves checkpoint refs out, but `git push --mirror` or a refspec such as `'refs/*:refs/*'` pushes them, and with them every untracked file under 5 MB that `.gitignore` does not list. Only push that way if that is what you want.
- Outside a repo, a shadow repo holds the snapshots:
  - On Windows it is `%LOCALAPPDATA%\claude-checkpoint\<folder>.git`. That folder is yours, isn't synced by OneDrive, and isn't emptied with temp files.
  - On macOS and Linux it is `~/.cache/claude-checkpoint/<folder>.git`.
  - It never runs on your home folder, a drive's root, or the Downloads, Desktop and Documents folders themselves (their OneDrive copies too). A project inside them is fine.
  - A folder's copy that no session has used for 30 days is deleted when a session starts.
- `.gitignore` is respected. `node_modules` and files over 5 MB are skipped.
- In a folder that is not a git repo there is no `.gitignore` to protect secrets. The shadow repo skips `.env` and every `.env.*` file, plus build folders, but any other secret file there (a key, a credentials file) is copied into the store, which lives in your user folder on this computer.
- Undo never writes an old version over a file whose current version this snapshot left out: a file that grew past 5 MB or is ignored now. It stays as it is, and the confirm card names it.
- The newest 30 restore points per project and session are kept.
- On Windows, the file jobs beside git (copying the index, removing files, sizing untracked files) run as PowerShell, with paths passed as data. Paths with spaces, backslashes and other letters work. Each snapshot starts PowerShell two or three times, which adds about a second.

## Limits

- Files git ignores and files over 5 MB are not covered. `.env` is "ignored" only where a `.gitignore` lists it or the folder has no git repo (the shadow repo skips `.env*`); in a repo whose `.gitignore` does not list it, `.env` is saved in the restore points like any other file.
- If Claude runs `git log --all` in a real repo, the `refs/checkpoints/*` commits are listed like any other ref.

It uses no model tokens and sends nothing anywhere: it runs plain `git` on this computer.

## Language

The interface is English. Set `MODZ_LANG=tr` in the `env` block of `~/.claude/settings.json` for Turkish.

## Credits

From partalemre's [MODZ](https://github.com/partalemre/MODZ/tree/main/mods/checkpoint) (MIT, licence in `LICENSE`). Changed for this repo: PowerShell support, Windows file jobs and store location, the `/mods` switch, a toast for a failed snapshot, and loading from the readable source in place of the built bundle.
