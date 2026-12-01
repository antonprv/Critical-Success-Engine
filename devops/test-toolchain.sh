#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$root/devops/initialize-toolchain.sh"
before="$PATH"
(
  CseInitializeToolchain "$root/src/CSEngine/package.json"
  cd "$root/src/CSEngine/Programs/Desktop"
  [ "$(node --version)" = 'v24.21.0' ]
  [ "$(pnpm --version)" = '12.4.1' ]
  bash -c '[ "$(node --version)" = v24.21.0 ] && [ "$(pnpm --version)" = 12.4.1 ]'
  echo 'PASS: nested workspace and child runtime'
)
[ "$PATH" = "$before" ]
(
  export CSE_NODE_HOME="$root/devops/nonexistent-node-home"
  if CseInitializeToolchain "$root/src/CSEngine/package.json"; then
    echo 'ASSERT: invalid explicit Node home accepted' >&2; exit 1
  fi
  [ "$PATH" = "$before" ]
)
echo 'PASS: parent PATH preserved; invalid explicit home rejected'
