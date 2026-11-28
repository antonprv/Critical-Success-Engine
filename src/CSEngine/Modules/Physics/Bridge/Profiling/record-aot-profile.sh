#!/usr/bin/env bash
# Records the base or functional AOT profiles and rebuilds the Release bundle. See README.md.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project="$here/../Bridge.csproj"
mode=()
suffix=""
case "${1:-}" in
	"") ;;
	--functional-only) mode=(--functional-only); suffix=.functional ;;
	*) echo "Usage: $0 [--functional-only]" >&2; exit 2 ;;
esac

# The main build (SIMD) and the fallback for browsers without WebAssembly SIMD each have their own profile: without SIMD,
# Vector<T> is .NET's managed code, other methods than the SIMD build runs.
record() {
	local binaries="$1" profile="$2"
	shift 2
	dotnet publish "$project" -c Release -p:CseAotProfile=true "$@"
	bundle="$(CSE_PHYSICS_BINARIES="$binaries" "$here/unpack-bundle.sh")"
	node "$here/record-aot-profile.mjs" "$bundle" "$here/$profile" "${mode[@]}"
	rm -rf "$(dirname "$bundle")"
	dotnet publish "$project" -c Release "$@"
}

record Physics "aot${suffix}.profile"
record PhysicsNoSimd "aot.nosimd${suffix}.profile" -p:CseNoSimd=true
