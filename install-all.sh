#!/usr/bin/env bash
# Installs (or updates) the my-mods marketplace and its mods for this user (macOS / Linux).
# Safe to run again: it updates the marketplace and every mod already installed, and installs the rest.
# An optional mod that is not installed yet is skipped; one that is installed is still updated.
#
# Usage:
#   ./install-all.sh                    # the default set
#   ./install-all.sh --all              # also the optional mods
#   ./install-all.sh --repo owner/repo  # a fork or another copy of this repo
set -u

REPO="Razchik/claude-mods"
ALL=0
MARKETPLACE="my-mods"
# In the marketplace, but not installed unless --all is given.
OPTIONAL=" context-distiller filetree model-picker search-distiller replay-theater screen-share secret-vault command-guard "
# Renamed mods, old:new. The old copy goes first, so no mod runs twice.
RENAMED="helper-desk:subagents cache-clock:cache-manager input-router:context-distiller research-router:search-distiller hq:subagents task-progress:subagents chat-inventory:overview blast-radius:command-guard model-router:model-picker reflect:rule-saver context-bar-plus:usage-bar"

while [ $# -gt 0 ]; do
  case "$1" in
    --all) ALL=1 ;;
    --repo) REPO="$2"; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
  shift
done

if ! command -v claude >/dev/null 2>&1; then
  echo "Claude Code's 'claude' command was not found. Install Claude Code first."
  exit 1
fi

# Add the marketplace, or refresh it if it is already here.
if claude plugin marketplace list 2>&1 | grep -Eq "^[[:space:]]*[^[:space:]]*[[:space:]]*${MARKETPLACE}[[:space:]]*$"; then
  echo "Updating marketplace ${MARKETPLACE}..."
  claude plugin marketplace update "$MARKETPLACE"
else
  echo "Adding marketplace ${REPO}..."
  claude plugin marketplace add "$REPO" --scope user
fi

# The mod list comes from the marketplace itself: this folder's copy, or the one Claude just downloaded.
HERE="$(cd "$(dirname "$0")" && pwd)"
MANIFEST="$HERE/.claude-plugin/marketplace.json"
[ -f "$MANIFEST" ] || MANIFEST="$HOME/.claude/plugins/marketplaces/$MARKETPLACE/.claude-plugin/marketplace.json"
if [ ! -f "$MANIFEST" ]; then
  echo "Could not find marketplace.json. Did 'claude plugin marketplace add $REPO' succeed?"
  exit 1
fi

FAILED=""

# The installed mods as JSON text on stdout; fails (non-zero) when `claude plugin list` itself fails.
installed_text() {
  claude plugin list --json 2>/dev/null
}

# New names whose old copy could not be removed, or whose old copy could not be checked.
BLOCKED=" "
# New names whose old copy was installed here: they are installed even when optional.
WANTED=" "
BEFORE="$(installed_text)" || BEFORE=""
for pair in $RENAMED; do
  old="${pair%%:*}"
  new="${pair#*:}"
  printf '%s' "$BEFORE" | grep -Fq "\"$old@$MARKETPLACE\"" && WANTED="$WANTED$new "
  # Says "not installed" on a machine that never had it, so the output is dropped and the list is checked instead.
  claude plugin uninstall "$old@$MARKETPLACE" --scope user --keep-data >/dev/null 2>&1
  if ! LISTED="$(installed_text)"; then
    echo "Could not list the installed mods, so $new is skipped (the old $old might still be installed). Run: claude plugin uninstall $old@$MARKETPLACE --scope user (or --scope project / local, wherever it was installed), then run this again."
    BLOCKED="$BLOCKED$new "
  elif printf '%s' "$LISTED" | grep -Fq "\"$old@$MARKETPLACE\""; then
    echo "The old mod $old is still installed, so $new is skipped. Run: claude plugin uninstall $old@$MARKETPLACE --scope user (or --scope project / local, wherever it was installed), then run this again."
    BLOCKED="$BLOCKED$new "
  fi
done

# On/Off and Shown/Hidden choices made in /mods move to the new names. A choice already saved under a new name wins.
SWITCHES="$HOME/.claude/mods/switches.json"
if [ -f "$SWITCHES" ]; then
  for pair in $RENAMED; do
    old="${pair%%:*}"
    new="${pair#*:}"
    for tail in "" ":hidden"; do
      if ! grep -Fq "\"$new$tail\"" "$SWITCHES"; then
        sed "s/\"$old$tail\"/\"$new$tail\"/g" "$SWITCHES" > "$SWITCHES.tmp" && mv "$SWITCHES.tmp" "$SWITCHES"
      fi
    done
  done
fi

# Read once, after the old copies are gone; empty when the list could not be read.
INSTALLED="$(installed_text)" || INSTALLED=""

for name in $(grep -o '"source": *"\./plugins/[^"]*"' "$MANIFEST" | sed 's#.*/plugins/##; s#"$##'); do
  if [[ "$BLOCKED" == *" $name "* ]]; then
    FAILED="$FAILED $name"
    continue
  fi
  IS_INSTALLED=0
  printf '%s' "$INSTALLED" | grep -Fq "\"$name@$MARKETPLACE\"" && IS_INSTALLED=1
  IS_OPTIONAL=0
  [[ "$OPTIONAL" == *" $name "* ]] && IS_OPTIONAL=1
  if [ "$ALL" -eq 0 ] && [ "$IS_OPTIONAL" -eq 1 ] && [ "$IS_INSTALLED" -eq 0 ] && [[ "$WANTED" != *" $name "* ]]; then
    echo "Skipping optional mod $name (use --all to include it)"
    continue
  fi
  if [ "$IS_OPTIONAL" -eq 0 ] || [ "$IS_INSTALLED" -eq 0 ]; then
    claude plugin install "$name@$MARKETPLACE" --scope user || FAILED="$FAILED $name"
  fi
  # Brings an already-installed mod up to the newest version.
  claude plugin update "$name@$MARKETPLACE" --scope user >/dev/null 2>&1
done

[ -n "$FAILED" ] && echo "These mods did not install:$FAILED"
echo "Done. Restart Claude Code, or run /reload-plugins in an open chat."
