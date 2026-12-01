#!/usr/bin/env bash
# Runs a project in the browser in dev mode: the engine's Vite dev server, as Run - dev does in the Project Manager.
#
# Usage: bash devops/run-project.sh <path to the .cseproject>
set -euo pipefail

case "${1:-}" in
  ""|-h|--help) sed -n '2,4p' "${BASH_SOURCE[0]}"; [ -n "${1:-}" ] && exit 0 || exit 2 ;;
esac
if [ "$#" -ne 1 ]; then echo "Expected one argument: the path to a .cseproject" >&2; exit 2; fi

case "$1" in *.cseproject) ;; *) echo "Not a .cseproject: $1" >&2; exit 2 ;; esac
[ -f "$1" ] || { echo "No such file: $1" >&2; exit 1; }
if grep -Eq '"Kind"[[:space:]]*:[[:space:]]*"Program"' "$1"; then
  echo "$1 is a program (desktop only): it does not run in a browser." >&2; exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORE="$(cd "$SCRIPT_DIR/.." && pwd)/src/CSEngine/Core"
. "$SCRIPT_DIR/initialize-toolchain.sh"
CseInitializeToolchain "$CORE/../package.json" || exit 1
FILE="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"

if [ ! -d "$CORE/node_modules" ]; then
  echo "Dependencies are not installed. Run: bash devops/build-all.sh --skip-physics" >&2; exit 1
fi

cd "$CORE"
CSE_PROJECT="$FILE" exec pnpm exec vite --host 127.0.0.1 --open
