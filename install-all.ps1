# Installs (or updates) the my-mods marketplace and its mods for this user.
# Safe to run again: it updates the marketplace and every mod already installed, and installs the rest.
# An optional mod that is not installed yet is skipped; one that is installed is still updated.
#
# Usage:
#   .\install-all.ps1                  # the default set
#   .\install-all.ps1 -All             # also the optional mods
#   .\install-all.ps1 -Repo owner/repo # a fork or another copy of this repo
param(
    [string]$Repo = 'Razchik/claude-mods',
    [switch]$All
)

$ErrorActionPreference = 'Continue'
$Marketplace = 'my-mods'
# In the marketplace, but not installed unless -All is given.
$Optional = @('context-distiller', 'filetree', 'model-picker', 'search-distiller', 'replay-theater', 'screen-share', 'secret-vault', 'command-guard')
# Renamed mods, old name = new name. The old copy goes first, so no mod runs twice.
$Renamed = @{ 'helper-desk' = 'subagents'; 'cache-clock' = 'cache-manager'; 'input-router' = 'context-distiller'; 'research-router' = 'search-distiller'; 'hq' = 'subagents'; 'task-progress' = 'subagents'; 'chat-inventory' = 'overview'; 'blast-radius' = 'command-guard'; 'model-router' = 'model-picker'; 'reflect' = 'rule-saver'; 'context-bar-plus' = 'usage-bar' }

if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
    # The desktop app brings its own claude.exe but does not put it on PATH: use the newest one.
    $bundled = Get-ChildItem "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe", "$env:APPDATA\Claude\claude-code\*\claude.exe" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime | Select-Object -Last 1
    if ($bundled) { Set-Alias claude $bundled.FullName }
}
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
    Write-Host "Claude Code's 'claude' command was not found. Install Claude Code first." -ForegroundColor Red
    exit 1
}

# Add the marketplace, or refresh it if it is already here.
$known = (claude plugin marketplace list 2>&1) -join "`n"
if ($known -match "(?m)^\s*\S*\s*$([regex]::Escape($Marketplace))\s*$") {
    Write-Host "Updating marketplace $Marketplace..."
    claude plugin marketplace update $Marketplace
} else {
    Write-Host "Adding marketplace $Repo..."
    claude plugin marketplace add $Repo --scope user
}

# The mod list comes from the marketplace itself: this folder's copy, or the one Claude just downloaded.
$manifest = Join-Path $PSScriptRoot '.claude-plugin\marketplace.json'
if (-not (Test-Path $manifest)) {
    $manifest = Join-Path $HOME ".claude\plugins\marketplaces\$Marketplace\.claude-plugin\marketplace.json"
}
if (-not (Test-Path $manifest)) {
    Write-Host "Could not find marketplace.json. Did 'claude plugin marketplace add $Repo' succeed?" -ForegroundColor Red
    exit 1
}

$names = (Get-Content $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).plugins | ForEach-Object { $_.name }
$failed = @()

# The installed mods as text, or $null when `claude plugin list` itself fails (then nothing is known).
function Get-InstalledText {
    try {
        $out = claude plugin list --json 2>$null
        if ($LASTEXITCODE -ne 0) { return $null }
        return ($out -join "`n")
    } catch {
        return $null
    }
}

# New names whose old copy could not be removed, or whose old copy could not be checked.
$blocked = @()
# New names whose old copy was installed here: they are installed even when optional.
$wanted = @()
$before = Get-InstalledText
foreach ($old in $Renamed.Keys) {
    # Says "not installed" on a machine that never had it, so the output is dropped and the list is checked instead.
    if ($before -and $before.Contains("`"$old@$Marketplace`"")) { $wanted += $Renamed[$old] }
    claude plugin uninstall "$old@$Marketplace" --scope user --keep-data *> $null
    $listed = Get-InstalledText
    if ($null -eq $listed) {
        Write-Host "Could not list the installed mods, so $($Renamed[$old]) is skipped (the old $old might still be installed). Run: claude plugin uninstall $old@$Marketplace --scope user (or --scope project / local, wherever it was installed), then run this again." -ForegroundColor Yellow
        $blocked += $Renamed[$old]
    } elseif ($listed.Contains("`"$old@$Marketplace`"")) {
        Write-Host "The old mod $old is still installed, so $($Renamed[$old]) is skipped. Run: claude plugin uninstall $old@$Marketplace --scope user (or --scope project / local, wherever it was installed), then run this again." -ForegroundColor Yellow
        $blocked += $Renamed[$old]
    }
}

# On/Off and Shown/Hidden choices made in /mods move to the new names. A choice already saved under a new name wins.
$switches = Join-Path $HOME '.claude\mods\switches.json'
if (Test-Path $switches) {
    $text = [IO.File]::ReadAllText($switches)
    foreach ($old in $Renamed.Keys) {
        foreach ($tail in '', ':hidden') {
            if (-not $text.Contains("`"$($Renamed[$old])$tail`"")) { $text = $text.Replace("`"$old$tail`"", "`"$($Renamed[$old])$tail`"") }
        }
    }
    [IO.File]::WriteAllText($switches, $text)
}

# Read once, after the old copies are gone.
$installedText = Get-InstalledText

foreach ($name in $names) {
    if ($blocked -contains $name) {
        $failed += $name
        continue
    }
    $isInstalled = ($null -ne $installedText) -and $installedText.Contains("`"$name@$Marketplace`"")
    if (-not $All -and $Optional -contains $name -and -not $isInstalled -and $wanted -notcontains $name) {
        Write-Host "Skipping optional mod $name (use -All to include it)"
        continue
    }
    if (-not ($Optional -contains $name -and $isInstalled)) {
        claude plugin install "$name@$Marketplace" --scope user
        if ($LASTEXITCODE -ne 0) { $failed += $name }
    }
    # Brings an already-installed mod up to the newest version.
    claude plugin update "$name@$Marketplace" --scope user | Out-Null
}

if ($failed.Count -gt 0) {
    Write-Host "These mods did not install: $($failed -join ', ')" -ForegroundColor Yellow
}
Write-Host "Done. Restart Claude Code, or run /reload-plugins in an open chat."
