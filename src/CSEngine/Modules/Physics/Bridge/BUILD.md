# Building physics-wasm (PhysicsBridge)

This compiles your actual `Framework.Physics` (CSPhysics wrapper) to a real
browser WebAssembly module, so `PhysicsWorker.ts` runs the same simulation
code as your Godot project - not a JS reimplementation and not Rapier/Cannon.

The project targets .NET 10. Vite prepares the matching runtime automatically:
`dev` and `build:dev` publish Debug; `build:test`, `build:prod` and `build`
publish Release. Both SIMD and scalar runtimes use the same policy.
Desktop Dev uses managed WASM too, so C# IL and debug symbols remain available;
Desktop Test/Prod can use the native AOT library.

Release assemblies keep their declared informational version without appending
the repository commit hash. This lets unchanged C# reuse its compiled/AOT output
after changes elsewhere in the repository. A C# source, compiler option, SDK or
AOT profile change can still require recompilation. Record the source revision
with the build artifact rather than using the managed assembly version for it.

## One-time setup

```bash
dotnet workload install wasm-tools
```

## Build

```bash
cd src/CSEngine/Modules/Physics/Bridge
dotnet publish -c Debug     # IL, portable PDB, WASM symbols and source maps
dotnet publish -c Release   # profiled AOT, trimming and IL stripping
```

Output lands in `src/CSEngine/Binaries/Physics/<configuration>/net10.0/browser-wasm/AppBundle/`.
The runtime and Webcil assemblies under `_framework/` are gzip-compressed.
Debug additionally includes portable PDBs and `managed-symbols/*.dll.map`,
generated from PDB method sequence points with C# source contents. The browser
profiler records sampled managed calls as `C# ...` timers on the Physics thread.
Use these Dev recordings to diagnose code paths; measure performance in Test/Prod.

## World coordinates

The worker can request Blender coordinates with `zUp: true` when creating
or resetting a world. The WASM host then calls `CreateWorldZUp`. Supply
gravity, poses, forces, query directions, and mesh vertices in that world
basis. Snapshots and query results use the same basis. The regular
`CreateWorld` export remains available for Y-up callers. Scene loading
uses `zUp: true` with `legacyGameCoordinates: true` while the game and
renderer still use Y-up. The worker converts commands on entry and
returns poses and query results in the caller's basis. Cached bridges
without the Z-up export use Y-up in this compatibility mode.

## AOT profile

The Release publish uses the base and functional profiles for the selected SIMD mode. Without the profiles an AOT
build can crash on the first `Step()`, so the build refuses to run. After changing physics code, use
`Profiling/record-aot-profile.sh` to refresh the base profiles, or pass `--functional-only` to refresh the functional
profiles without running the timed workloads. Check the published build with `Profiling/check-physics.sh`. Both scripts are
explained in `Profiling/README.md`.

## Hosts without WebAssembly SIMD

The main build is compiled with WebAssembly SIMD (`WasmEnableSIMD`): CSPhysics is written on `Vector<T>`, and SIMD
instructions are what make it fast. A browser or embedded host without SIMD can't run that build at all - its
`dotnet.js` stops with "This browser/engine doesn't support WASM SIMD". There is no way to switch SIMD off at load time:
a SIMD instruction in a wasm module makes the whole module invalid for such a host. So there is a second runtime:

```bash
dotnet publish Bridge.csproj -c Release -p:CseNoSimd=true   # -> Binaries/PhysicsNoSimd/...
```

`CseNoSimd` turns SIMD off for the wasm and defines `CSE_NO_SIMD` for every project (`Directory.Build.props`, with its own
`obj/nosimd`, `bin/nosimd`). Without SIMD .NET runs `Vector<T>` as generic per-element code; in this build the wide math
of CSPhysics (`FMathWide`: Max/Min/Abs/Floor/Sqrt, `MathHelper` Sin/Cos/Acos/reciprocals) goes through FastMath per
lane instead (the `*Precise` functions: full float precision, no runtime math calls). It has its own AOT profile
pair (`Profiling/aot.nosimd.profile` and `Profiling/aot.nosimd.functional.profile`, recorded by the same script).

`PhysicsWasmLoader.ts` checks SIMD with the very bytes `dotnet.js` validates and loads `/physics-wasm-nosimd/` when it
is missing; `PhysicsWasmPlugin.ts` serves and copies both folders (`PHYSICS_WASM_NOSIMD_DIR` overrides the fallback's).
`devops/build-physics.sh` and `build-all` publish both. Without the fallback build, hosts without SIMD run without
physics; everyone else is unaffected. `dotnet test -p:CseNoSimd=true` runs the physics tests on the fallback math.

## Wire it into the engine

`Source/Workers/Physics/PhysicsWasmLoader.ts` loads the runtime from
`/physics-wasm/_framework/dotnet.js`. Nothing has to be copied by hand - the
Vite build already handles it (`src/CSEngine/Core/BuildTools/PhysicsWasmPlugin.ts`):

- `pnpm dev` serves the Debug bundle directly under `/physics-wasm/_framework/`;
- `pnpm build:dev` copies Debug, while `build:test`, `build:prod` and `build` copy Release into `src/CSEngine/Binaries/Core/physics-wasm/_framework`,
  so `pnpm preview` and any static host serve it from the same URL.

To use a runtime from somewhere else, set `PHYSICS_WASM_DIR` (absolute, or relative
to `src/CSEngine/Core`) for `pnpm dev` / `pnpm build`. An explicit override skips
automatic preparation of that variant. Without an overridden runtime the game
runs without physics; a failed automatic publish stops the build.

## Manual smoke test (before wiring up the worker)

Serve the AppBundle folder with any static file server (it must be served
over http(s), not `file://`, for wasm streaming compilation) and open
`index.html`. `main.js` boots the runtime and logs a hint; from the devtools
console:

```js
PhysicsBridge.CreateWorld(0, -20, 0, 8, 1, false, 0.8, 2);   // gravity, velocityIterations, substeps, multithreading, friction, maxRecoveryVelocity
const shape = PhysicsBridge.AddSphereShape(0.5);
// shape, pos(3), quat(4), mass, layer, mask, ownerId, kind(0 solid), continuousDetection
const body = PhysicsBridge.AddDynamicBody(shape, 0, 5, 0, 0, 0, 0, 1, 1, 1, -1, 1, 0, false);
PhysicsBridge.Step(0.016); // -> 14 numbers: [bodyId, pos(3), quat(4), linearVelocity(3), angularVelocity(3)] - y a hair below 5, linear y about -0.3
```

If that returns a falling sphere's transform, the wasm build itself is good
and any remaining problem is in `PhysicsWorker.ts`'s own loading/boot code,
not the C# side.

## If it doesn't build

- **Restore fails / can't reach NuGet**: this project itself has zero
  `PackageReference`s (checked - only the two vendored FastMath projects had
  any, and only under a `net462` condition that's been removed here), so a
  restore failure means your environment can't reach `nuget.org` at all, not
  a problem with this project's dependencies.
- **CS0121 "ambiguous call" all over the vendored CSPhysics code**: this is the
  duplicate-compilation trap the original `Physics/Core/Build.md` in your
  Setup project warns about - it happens when CSPhysics's `.cs` files get compiled
  into two assemblies at once. Shouldn't occur here (`vendor/CSPhysics` and
  `vendor/CSPhysics.Utilities` are separate project directories, each built into
  its own DLL, and `Bridge/` only references them via `ProjectReference`,
  never globs their source directly) - but if you move files around, keep
  each vendored project's source inside its own project directory and out of
  `Bridge/`.
- **Trimming/AOT-related build failures**: Debug retains IL without trimming.
  Release requires a valid AOT profile; re-record it when adding managed physics
  paths and run the smoke checks against the published runtime.
- **A `PlatformNotSupportedException` or silent wrong results from
  `Avx.IsSupported` code paths**: `Tree_BinnedBuilder.cs`, `Tree_SelfQueries.cs`,
  and `Bodies*.cs` under `vendor/CSPhysics` branch on `Avx.IsSupported` (false
  under wasm) with what looks like a portable fallback in every case I checked
  - but I did not build this myself to confirm every fallback path is actually
  exercised correctly under wasm. If `Step()` throws or returns garbage
  transforms, this is the first place to look.

## Extending the bridge

Everything in `Bridge/PhysicsBridge.cs` follows one pattern: flatten Vector3/Quaternion into individual `double`
parameters (JSExport's built-in marshaler doesn't know those struct types), mint your own `int` id for any handle you
hand back to JS, and keep the real `Physics` handle in one of the `Dictionary<int, T>` fields. Variable-length input
(point clouds, triangle soups) goes in as `[JSMarshalAs<JSType.Array<JSType.Number>>] double[]`, multi-value results
come back as a flat `double[]` whose layout is documented on the method.

The whole `PhysicsWorld` API is exposed now (convex hulls, triangle meshes, dynamic/kinematic/static bodies, character
moves, projectile and sphere sweeps, velocity/awake getters and setters). To add a method: write it in `PhysicsBridge.cs`,
mirror its signature in `Core/Source/Workers/Physics/PhysicsBridgeContract.ts`, use it from `PhysicsWorld.ts` (that file
is the only TypeScript that talks to the bridge), and expose it to scripts through `PhysicsService` if gameplay code
needs it.

One known soft spot: `MoveCharacter` takes 16 parameters. If the JS marshaller ever complains, pack the four
`CharacterMoveOptions` values (and `layer`/`mask`) into a `double[]` parameter instead.
