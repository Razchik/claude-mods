# command-guard

Holds a risky Bash or PowerShell command before it runs and shows you what it would change, so you decide whether it goes ahead. It also holds an edit to a file another chat on this machine changed in the last half hour, and, when you write house rules, a command that may break one.

## Token use

Calls Haiku only in a project that has `.claude/house-rules.md`: once for each new command that the built-in checks do not hold and that is not plainly read-only. Without that file it uses no tokens.

## What you see

When Claude runs one of the commands below, the call stops and a card opens above the prompt. It shows the command, one plain sentence about what it would throw away, whether that can be undone, and the affected files grouped by folder with their sizes. Two buttons answer it:

- **Run anyway** (`r`) lets the command run as written.
- **Keep my work** (`k`) refuses it. It has the focus in the terminal, so Enter is the safe answer, and a toast confirms nothing was thrown away.

`d` shows the rest of a long list. Claude is told the command was held and why, and is asked not to retry unless you say so. A command that would lose nothing (no such file, no uncommitted changes) runs with no card.

| Bash | PowerShell | What the card lists |
|---|---|---|
| `rm -r`, `rm -f`, `rm -rf` | `Remove-Item -Recurse` or `-Force` (also `rm`, `del`, `ri`, `rd`, `rmdir`, `erase`, `-r`, `-fo`), `cmd /c rd /s`, `del /s /q` | The files it would delete, with sizes, and how many git tracks. Build output git ignores (`node_modules`, `dist`, `build` …) runs with no card. |
| `> file`, `cp`/`mv` onto a file, `truncate`, `dd of=`, `shred`, `tee` | `Set-Content`, `Add-Content`, `Clear-Content`, `Out-File`, `Tee-Object`, `New-Item -Force`, `Copy-Item`/`Move-Item` onto a file, `git log`/`git diff --output`, `>`, `>>`, `2>` | Existing files whose contents git can't bring back. A missing file, one git has unchanged, or an ignored log runs with no card. |
| `git reset --hard`, `git checkout -- paths`, `git restore`, `git switch -f` | the same, as `git`, `git.exe`, `& git` or a full path to git | Files with uncommitted changes, and commits a reset moves back past. |
| `git clean` | `git clean` | The untracked paths it would remove (from `git clean -n`). |
| `git push --force`, `-f`, `--force-with-lease`, `+ref`; `git push --delete` | the same | Commits on the remote branch the push would drop. Always held. |
| `git stash drop`/`clear`, `git branch -D`, `git worktree remove --force` | the same | The stashes, or the commits no other branch has, or the files in the worktree. |
| `find … -delete`, `xargs rm`, `curl … \| bash` | `… \| Remove-Item -Force`, `Invoke-Expression $x`, `-EncodedCommand` | A note that what it acts on is only known as it runs: always held. |
| docker, terraform, kubectl, rsync, database clients, migrations | the same | What each would remove, or the statement named. |
| | `Remove-ItemProperty`, `Format-Volume`, `Clear-Disk`, `Clear-RecycleBin`, `format`, `robocopy /mir` or `/purge`; a delete or write in the registry or another non-file drive (`HKCU:\…`, `Env:\…`, `Cert:\…`) | Always held: a registry value, a disk or a mirror can't be measured first. |
| | `… \| Remove-Item` (any switches), `& $cmd`, `& ( … )`, `Remove-Item @args`, `… | % Delete` (ForEach-Object calling a member), `[IO.File]::Delete(…)`, `WriteAllText`, `.Delete()` | Always held: what it acts on, or the command itself, is only known as it runs. |

It follows `cd`, `pushd`/`popd`, `Set-Location`, `Push-Location`/`Pop-Location` and `git -C` on the same line, and reads the command inside `bash -c`, `sh -c`, `eval`, `$(…)`, `powershell -Command`, `pwsh -c`, `cmd /c`, `wsl <command>`, `Start-Process` of cmd, PowerShell, bash or wsl with `-ArgumentList`, and `Invoke-Expression`. In PowerShell it reads `;` chains, backtick line continuation, `( … )`, `$( … )` and `{ … }` script blocks; quoted text and comments are never read as a command. A script block run with `& { … }` or `. { … }` is read for what it runs, so `& { Get-ChildItem }` runs with no card. Read-only PowerShell (`Get-ChildItem`, `Get-Content`, `Select-String` …) is never held.

A PowerShell command's files are measured with PowerShell (`powershell.exe` on Windows, `pwsh` elsewhere), with the paths passed as data, so paths with spaces, backslashes or brackets work. A Bash command's are measured with `bash`.

A risky call nobody can answer is refused at once: from a subagent, or in a chat with no screen attached (`claude -p`, the SDK, a desktop chat left in the background). If it would lose nothing, it runs.

**If a check fails, the command is held.** A measurement that can't run (no PowerShell, a timeout) shows the card with "couldn't measure it", and a guard that throws refuses a risky command. It never waves a command through because a check broke.

## Turning it off

`/mods` turns it off in every chat (`"command-guard": false` in `~/.claude/mods/switches.json`). While it is off, nothing is held: risky Bash and PowerShell commands run without a card, edits to files another chat changed are not held, and house rules are not checked. A missing or broken `switches.json` leaves it on.

## House rules

Write the rules you want Claude to keep in `.claude/house-rules.md` at the project root, one per line or list item. With the file there, each Bash or PowerShell command that wasn't held and isn't a plain read is put to a judge (`haiku`, on your own account, at most once per exact command per session):

- **allow**: the command runs.
- **ask**: the command is held on an amber card naming the rule.
- **block**: the command is refused, and Claude reads which rule it breaks.

If the judge can't answer, the command runs: a house rule is a caution, not a lock. Without the file this costs nothing and sends nothing anywhere.

## Another chat's edit

If Claude is about to edit a file that another chat on this machine edited in the last 30 minutes, the edit is held on an amber card: **Skip this edit** (`s`) or **Edit anyway** (`e`). With nobody there to answer, the edit goes ahead. The notes live in the plugin's own store, one entry per chat.

## Limits

- It reads the command text and does not run it. Not caught:
  - aliases and functions you defined, and scripts that call `rm` or `Remove-Item` (`./clean.ps1`, `. ./clean.ps1`)
  - programs that delete on their own (`node -e`, `python -c`)
  - `Start-Process` of any program other than cmd, PowerShell, bash or wsl
  - .NET calls other than the File and Directory deletes, moves and writes
  - a plain delete without `-r`/`-f`/`-Recurse`/`-Force`, as on the Bash side: `Remove-Item *.ts` and `cmd /c del *.ts` run, just as `rm *.ts` does
- A write to a path only known when the command runs (`Set-Content $file`, `cp "$a" "$b"`) is not measured and runs.
- Only the first risky part of a command line is measured. **Run anyway** runs the whole line as written.
- One command is held at a time. If nobody answers within 10 minutes, or you interrupt the turn, the command is refused.
- The session's scratchpad exemption (a delete inside the session's own scratchpad runs) works on macOS and Linux only; on Windows those deletes are measured like any other.
- This is a safety net, not a permission system. Use permission rules for a hard block.

## Language

The interface is English. Set `MODZ_LANG=tr` in the `env` block of `~/.claude/settings.json` for Turkish.

## Credits

Adapted from [anthropics/claude-code-playground](https://github.com/anthropics/claude-code-playground) (`claude-code/mods/command-guard`), Apache-2.0, through partalemre's [MODZ](https://github.com/partalemre/MODZ/tree/main/mods/blast-radius). The licence is in `LICENSE`; what this repo changed is listed in `NOTICE`.
