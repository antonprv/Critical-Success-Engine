#!/usr/bin/env bash
# Builds and packages the engine programs: Project Manager, UI Designer, Profiler and CSTables.
# Afterwards removes the packager's leftover folders if they are still there.
#
# Usage: bash devops/build-programs.sh [--windows | --linux | --all]
#   --windows   package the Windows executables only
#   --linux     package the Linux AppImages only
#   --all       both (the default)
set -euo pipefail

SYSTEMS="--all"
for arg in "$@"; do
  case "$arg" in
    --windows|--linux|--all) SYSTEMS="$arg" ;;
    -h|--help) sed -n '2,8p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PROGRAMS="$ROOT/src/CSEngine/Binaries/Programs"
DESKTOP="$ROOT/src/CSEngine/Programs/Desktop"
. "$SCRIPT_DIR/initialize-toolchain.sh"
CseInitializeToolchain "$ROOT/src/CSEngine/package.json" || exit 1

remove_program_leftovers() {
  [ -d "$PROGRAMS" ] || return 0
  rm -rf "$PROGRAMS/packing"
  find "$PROGRAMS" -depth \( -name win-unpacked -o -name linux-unpacked -o -name builder-debug.yml -o -name builder-effective-config.yaml \) -exec rm -rf {} +
}

status=0
(cd "$DESKTOP" && pnpm package:programs "$SYSTEMS") || status=$?
remove_program_leftovers
exit "$status"
