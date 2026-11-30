#!/usr/bin/env bash
# Publishes the native physics library for Linux (Modules/Physics/Native, NativeAOT, linux-x64) from Windows, in WSL,
# and puts it where a desktop build takes it: src/CSEngine/Binaries/PhysicsNative/Release/net10.0/linux-x64/publish/.
# NativeAOT can't cross-compile to Linux, so it runs inside WSL on a copy of the physics sources (the Windows tree's
# obj/ folders stay as they are). No root needed: the .NET SDK goes to ~/.dotnet, and zig's C compiler stands in for
# clang as the linker (it brings its own libc to link against) - with clang installed (sudo apt install clang), that
# one is used instead.
#   bash devops/publish-physics-native-linux.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
distro=()
if [ -n "${CSE_WSL_DISTRO:-}" ]; then
	distro=(-d "$CSE_WSL_DISTRO")
fi

MSYS_NO_PATHCONV=1 wsl.exe "${distro[@]}" -- bash -s -- "$root" <<'INSIDE'
set -euo pipefail
case "$1" in
  [A-Za-z]:[\\/]*)
    repository="$(wslpath -u "$1")"
    ;;
  /*)
    repository="$1"
    ;;
  *)
    echo "ERROR: expected a Windows drive path or an absolute WSL path, got: $1" >&2
    exit 1
    ;;
esac
engine="$repository/src/CSEngine"
work="$HOME/cse-physics-native"

if [ ! -x "$HOME/.dotnet/dotnet" ]; then
	echo "physics-native: the .NET SDK into ~/.dotnet"
	curl -fsSL https://dot.net/v1/dotnet-install.sh -o /tmp/dotnet-install.sh
	bash /tmp/dotnet-install.sh --version 10.0.401 --install-dir "$HOME/.dotnet" > /tmp/dotnet-install.log
fi
export PATH="$HOME/.dotnet:$HOME/.local/bin:$PATH"
export DOTNET_CLI_TELEMETRY_OPTOUT=1

# a clang of the system, or ours (zig's, written again each time)
if ! command -v clang > /dev/null || [ "$(command -v clang)" = "$HOME/.local/bin/clang" ]; then
	zig="$HOME/.local/zig"
	if [ ! -x "$zig/zig" ]; then
		echo "physics-native: zig (its C compiler links NativeAOT) into $zig"
		mkdir -p "$zig"
		curl -fsSL https://ziglang.org/download/0.14.1/zig-x86_64-linux-0.14.1.tar.xz | tar -xJ -C "$zig" --strip-components=1
	fi
	mkdir -p "$HOME/.local/bin"
	# zig's linker is lld, which with --gc-sections drops the sections NativeAOT finds its modules by (and doesn't
	# take -z nostart-stop-gc): the flag is left out
	cat > "$HOME/.local/bin/clang" <<WRAPPER
#!/bin/bash
arguments=()
for argument in "\$@"; do
	[ "\$argument" = "-Wl,--gc-sections" ] || arguments+=("\$argument")
done
exec "$zig/zig" cc -target x86_64-linux-gnu.2.28 "\${arguments[@]}"
WRAPPER
	chmod +x "$HOME/.local/bin/clang"
fi

# the physics sources, fresh each time (obj/ and bin/ of this copy only)
rm -rf "$work"
mkdir -p "$work/Modules/Physics/Bridge" "$work/Modules/Common"
cp "$engine/Directory.Build.props" "$work/"
cp -r "$engine/Modules/Common/Math" "$work/Modules/Common/"
for project in CSPhysics CSPhysics.Utilities Integration Native; do
	cp -r "$engine/Modules/Physics/$project" "$work/Modules/Physics/"
done
cp "$engine/Modules/Physics/Bridge/PhysicsBridge.cs" "$engine/Modules/Physics/Bridge/ModuleAttributes.cs" "$work/Modules/Physics/Bridge/"
find "$work" -type d \( -name obj -o -name bin \) -prune -exec rm -rf {} +

cd "$work/Modules/Physics/Native"
dotnet publish -c Release -r linux-x64 -p:StripSymbols=false -nologo -v quiet
published="$work/Binaries/PhysicsNative/Release/net10.0/linux-x64/publish"
target="$engine/Binaries/PhysicsNative/Release/net10.0/linux-x64/publish"
mkdir -p "$target"
cp "$published/PhysicsBridge.so" "$target/"
echo "physics-native: $target/PhysicsBridge.so"
INSIDE
