# Installs the my-mods marketplace and all its mods on this machine (user scope).
# Usage: .\install-all.ps1 -Repo <github-user>/claude-mods
param([Parameter(Mandatory = $true)][string]$Repo)

$mods = 'brain-dump','cache-clock','chat-inventory','context-bar-plus','efficient-browser-use','effort-optimizer',
        'handoff','helper-desk','mods','reflect','replay-theater','research-router',
        'savings-proof','screen-share'

claude plugin marketplace add $Repo --scope user
foreach ($m in $mods) { claude plugin install "$m@my-mods" --scope user }
Write-Host "Done. Run /reload-plugins in any open Claude Code chat."
