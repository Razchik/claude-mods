#!/usr/bin/env bash
# Installs (or updates) the my-mods marketplace and its mods for this user (macOS / Linux).
# Safe to run again: it updates the marketplace and skips mods already installed.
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
OPTIONAL=" input-router model-router research-router replay-theater "
# Renamed mods, old:new. The old copy goes first, so no mod runs twice.
RENAMED="helper-desk:hq cache-clock:cache-manager"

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

# New names whose old copy could not be removed.
BLOCKED=" "
for pair in $RENAMED; do
  old="${pair%%:*}"
  new="${pair#*:}"
  # Says "not installed" on a machine that never had it, so the output is dropped and the list is checked instead.
  claude plugin uninstall "$old@$MARKETPLACE" --scope user --keep-data >/dev/null 2>&1
  if claude plugin list --json 2>/dev/null | grep -Fq "\"$old@$MARKETPLACE\""; then
    echo "The old mod $old is still installed, so $new is skipped. Run: claude plugin uninstall $old@$MARKETPLACE"
    BLOCKED="$BLOCKED$new "
  fi
done

for name in $(grep -o '"source": *"\./plugins/[^"]*"' "$MANIFEST" | sed 's#.*/plugins/##; s#"$##'); do
  if [ "$ALL" -eq 0 ] && [[ "$OPTIONAL" == *" $name "* ]]; then
    echo "Skipping optional mod $name (use --all to include it)"
    continue
  fi
  if [[ "$BLOCKED" == *" $name "* ]]; then
    FAILED="$FAILED $name"
    continue
  fi
  claude plugin install "$name@$MARKETPLACE" --scope user || FAILED="$FAILED $name"
  # Brings an already-installed mod up to the newest version.
  claude plugin update "$name@$MARKETPLACE" --scope user >/dev/null 2>&1
done

[ -n "$FAILED" ] && echo "These mods did not install:$FAILED"
echo "Done. Restart Claude Code, or run /reload-plugins in an open chat."
