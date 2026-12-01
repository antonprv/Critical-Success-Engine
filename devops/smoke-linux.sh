#!/usr/bin/env bash
# The Linux executables (AppImages), packaged and run on Linux from a Windows machine, in WSL: a clone of the committed
# branch in the WSL home (~/cse-linux; uncommitted changes are not in it), Node and pnpm of the versions this machine
# has (in ~/.local/node, no root), then `xvfb-run -a pnpm smoke:exe` - the same smoke test CI runs on Ubuntu.
#
#   bash devops/smoke-linux.sh                   in the default WSL distribution
#   CSE_WSL_DISTRO=Ubuntu-24.04 bash devops/smoke-linux.sh
#
# Once, in the distribution, what Electron and the virtual screen need (Ubuntu 24.04):
#   sudo apt-get install libnss3 libasound2t64 xvfb xauth
#
# On Linux itself: cd src/CSEngine/Programs/Desktop && xvfb-run -a pnpm smoke:exe
set -euo pipefail

# the Windows path (C:/...): wslpath turns it into /mnt/c/...
root="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
. "$root/devops/initialize-toolchain.sh"
CseInitializeToolchain "$root/src/CSEngine/package.json" || exit 1
branch="$(git -C "$root" rev-parse --abbrev-ref HEAD)"
node="$(node --version)"
pnpm="$(pnpm --version)"
distro=()
if [ -n "${CSE_WSL_DISTRO:-}" ]; then
	distro=(-d "$CSE_WSL_DISTRO")
fi

# Git Bash would turn the Linux paths below into Windows ones
MSYS_NO_PATHCONV=1 wsl.exe "${distro[@]}" -- bash -s -- "$root" "$branch" "$node" "$pnpm" <<'INSIDE'
set -euo pipefail
repository="$(wslpath -u "$1")"
branch="$2"
node="$3"
pnpm="$4"

tools="$HOME/.local/node/$node"
if [ ! -x "$tools/bin/node" ]; then
	echo "smoke-linux: Node $node into $tools"
	mkdir -p "$tools"
	curl -fsSL "https://nodejs.org/dist/$node/node-$node-linux-x64.tar.xz" | tar -xJ -C "$tools" --strip-components=1
fi
export PATH="$tools/bin:$PATH"
if [ "$(pnpm --version 2>/dev/null || true)" != "$pnpm" ]; then
	npm install -g "pnpm@$pnpm" --silent
fi

clone="$HOME/cse-linux"
if [ ! -d "$clone/.git" ]; then
	git clone -q --branch "$branch" "$repository" "$clone"
fi
# a mirror of the branch as it is committed: whatever it had of its own goes
git -C "$clone" fetch -q origin "$branch"
git -C "$clone" checkout -q -B "$branch" FETCH_HEAD
git -C "$clone" clean -qfdx -e node_modules
echo "smoke-linux: $(git -C "$clone" log --oneline -1)"

cd "$clone/src/CSEngine"
pnpm install --frozen-lockfile --silent
cd Programs/Desktop
# the virtual screen, not the desktop's (as on CI)
env -u DISPLAY -u WAYLAND_DISPLAY xvfb-run -a pnpm smoke:exe
INSIDE
