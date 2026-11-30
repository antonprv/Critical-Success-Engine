#!/usr/bin/env bash
# Build the engine-owned Physics runtimes once, as part of the engine build:
# Debug + Release, SIMD + no-SIMD WebAssembly, and the Linux NativeAOT library.
# Project Run / Editor Play only serve these outputs; they never publish Physics.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ENGINE="$ROOT/src/CSEngine"
BRIDGE="$ENGINE/Modules/Physics/Bridge/Bridge.csproj"
NATIVE="$ENGINE/Modules/Physics/Native/Native.csproj"
LOG="$SCRIPT_DIR/publish.log"

die() {
  printf '\033[31mERROR: %s\033[0m\n' "$1" >&2
  exit 1
}

command -v dotnet >/dev/null 2>&1 || die "The .NET 10 SDK is required to build the Physics runtimes."
[ -f "$BRIDGE" ] || die "Physics Bridge project not found: $BRIDGE"
[ -f "$NATIVE" ] || die "Native Physics project not found: $NATIVE"

if ! dotnet workload list 2>/dev/null | grep -q 'wasm-tools'; then
  echo "WARNING: wasm-tools workload looks missing; attempting the publish anyway."
fi

: > "$LOG"
publish_wasm() {
  local configuration="$1"
  local no_simd="$2"
  local label="$configuration SIMD"
  local args=(
    publish "$BRIDGE" -c "$configuration"
    -p:TrimmerSingleWarn=false -nologo -v:normal
  )

  if [ "$no_simd" -eq 1 ]; then
    label="$configuration no-SIMD"
    args+=(-p:CseNoSimd=true)
  fi

  echo "Physics WASM: $label"
  if ! dotnet "${args[@]}" >> "$LOG" 2>&1; then
    tail -n 100 "$LOG" >&2 || true
    die "Physics WASM publish failed: $label"
  fi

  local runtime_name="Physics"
  if [ "$no_simd" -eq 1 ]; then
    runtime_name="PhysicsNoSimd"
  fi
  local runtime_dir="$ENGINE/Binaries/$runtime_name/$configuration/net10.0/browser-wasm/AppBundle/_framework"
  local required=(
    dotnet.js dotnet.boot.js dotnet.native.js dotnet.runtime.js
    dotnet.native.wasm.gz PhysicsBridge.wasm.gz Physics.Integration.wasm.gz
    CSPhysics.wasm.gz CSPhysics.Utilities.wasm.gz FastMath.wasm.gz
  )
  if [ "$configuration" = "Release" ]; then
    required+=(aot-instances.wasm.gz)
  fi
  for file in "${required[@]}"; do
    [ -s "$runtime_dir/$file" ] || die "Missing or empty Physics artifact: $runtime_dir/$file"
  done
}

for configuration in Debug Release; do
  publish_wasm "$configuration" 0
  publish_wasm "$configuration" 1
done

echo "Physics NativeAOT: Release linux-x64"
if ! dotnet publish "$NATIVE" -c Release -r linux-x64 \
  -p:StripSymbols=false -nologo -v:normal >> "$LOG" 2>&1; then
  tail -n 100 "$LOG" >&2 || true
  die "Linux NativeAOT Physics publish failed."
fi

NATIVE_RUNTIME="$ENGINE/Binaries/PhysicsNative/Release/net10.0/linux-x64/publish/PhysicsBridge.so"
[ -s "$NATIVE_RUNTIME" ] || die "Linux NativeAOT output is missing or empty: $NATIVE_RUNTIME"

echo "Physics runtimes published. Log: $LOG"
