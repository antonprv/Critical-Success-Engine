# Source this in a CSE Bash entry point. It changes only that process and its descendants.
CseInitializeToolchain() {
  local manifest="$1" nodeVersion pnpmVersion nodeHome pnpmHome oldPath="$PATH"
  nodeVersion="$(sed -nE 's/^[[:space:]]*"node":[[:space:]]*"([0-9]+\.[0-9]+\.[0-9]+)"[,]?[[:space:]]*$/\1/p' "$manifest")"
  pnpmVersion="$(sed -nE 's/^[[:space:]]*"pnpm":[[:space:]]*"([0-9]+\.[0-9]+\.[0-9]+)"[,]?[[:space:]]*$/\1/p' "$manifest")"
  if [[ ! "$nodeVersion" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ || ! "$pnpmVersion" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo 'CSE toolchain manifest must pin exact Node and pnpm versions.' >&2; return 1
  fi
  local -a nodeHomes=() pnpmHomes=()
  if [ -n "${CSE_NODE_HOME:-}" ]; then
    nodeHomes+=("$CSE_NODE_HOME")
  else
    if command -v cygpath >/dev/null 2>&1 && [ -n "${LOCALAPPDATA:-}" ]; then
      nodeHomes+=("$(cygpath -u "$LOCALAPPDATA")/Author Software/nvm/installs/v$nodeVersion")
    fi
    if [ -n "${NVM_HOME:-}" ]; then nodeHomes+=("$NVM_HOME/v$nodeVersion" "$NVM_HOME/installs/v$nodeVersion"); fi
    nodeHomes+=("${NVM_DIR:-$HOME/.nvm}/versions/node/v$nodeVersion/bin" "$HOME/.local/node/v$nodeVersion/bin")
    if command -v node >/dev/null 2>&1; then nodeHomes+=("$(dirname "$(command -v node)")"); fi
  fi
  for nodeHome in "${nodeHomes[@]}"; do
    if command -v cygpath >/dev/null 2>&1; then nodeHome="$(cygpath -u "$nodeHome")"; fi
    [ -x "$nodeHome/node" ] || [ -x "$nodeHome/node.exe" ] || continue
    if [ -n "${CSE_PNPM_HOME:-}" ]; then
      pnpmHomes=("$CSE_PNPM_HOME")
    else
      pnpmHomes=("$nodeHome/node_modules/pnpm" "$nodeHome")
      if command -v pnpm >/dev/null 2>&1; then pnpmHomes+=("$(dirname "$(command -v pnpm)")"); fi
    fi
    for pnpmHome in "${pnpmHomes[@]}"; do
      if command -v cygpath >/dev/null 2>&1; then pnpmHome="$(cygpath -u "$pnpmHome")"; fi
      [ -x "$pnpmHome/pnpm" ] || [ -x "$pnpmHome/pnpm.exe" ] || continue
      export PATH="$pnpmHome:$nodeHome:$oldPath"
      hash -r
      if (cd "$(dirname "$manifest")/Programs/Desktop" &&
          [ "$(node --version 2>/dev/null)" = "v$nodeVersion" ] &&
          [ "$(pnpm --version 2>/dev/null)" = "$pnpmVersion" ]); then
        return 0
      fi
      export PATH="$oldPath"; hash -r
    done
  done
  echo "CSE requires Node $nodeVersion and pnpm $pnpmVersion; set CSE_NODE_HOME and CSE_PNPM_HOME to executable directories." >&2
  return 1
}
