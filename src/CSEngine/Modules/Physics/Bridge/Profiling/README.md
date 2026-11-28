# Profile-guided AOT for PhysicsBridge

The Release build of PhysicsBridge uses the base and functional AOT profiles for its SIMD mode. Without profiles the
AOT build compiles fine but crashes on the first `Step()`:

```
RuntimeError: null function or function signature mismatch
  at ...NarrowPhase_1_TCallbacks_GSHAREDVT_OnPrepare...
```

## Why

On WebAssembly, Mono's AOT compiler deliberately does not compile methods of generic classes instantiated over value
types as real instances (`add_generic_class_with_depth` in `mono/mini/aot-compiler.c`, the `TARGET_WASM` branch). It
emits shared "gsharedvt" code instead. CSPhysics's hot paths are exactly that kind of method: `ConvexCollisionTask<...>`,
the solver's `TypeProcessor<...>`, `NarrowPhase<TCallbacks>`, `Solver<TCallbacks>`. gsharedvt code is slow, and in
.NET 10.0.12 it also crashes here.

Methods listed in an AOT profile are compiled as concrete instances. The SDK also adds `profile-only`, so everything
missing from the profile runs in the interpreter. That is correct but about 15x slower, and it also makes
`dotnet.native.wasm` much smaller.

## When to re-record

The profile has to run every hot path **at the size the engine runs it**, not just once: a path only a big input takes
(a tree built over hundreds of triangles, many solver batches) is a different set of generic instances. The SDF chunk
mesh build was missing and ran interpreted, 9x slower (512 triangles: 1.55 -> 0.17 ms), until the recorder ran the
chunk rebuild and the perf stand's physics-2000 scene too (`record-aot-profile.mjs`).

Re-record whenever the physics code changes in a way that adds or renames methods on the hot path: CSPhysics, Integration,
the bridge API, new shapes or features. Missing ordinary methods run interpreted;
missing targets of generic managed function pointers can instead fail at the
AOT/interpreter boundary with a function-signature mismatch. The dense-mesh smoke
case below must pass on the actual published runtime.

```bash
src/CSEngine/Modules/Physics/Bridge/Profiling/record-aot-profile.sh
```

Pass `--functional-only` to refresh `aot.functional.profile` and `aot.nosimd.functional.profile` using the feature,
mesh sweep, dense mesh and capacity scenarios. This mode skips the timed workloads and retains both base profiles.
Use the full recorder when those workloads need to cover newly changed code.

The script:
1. builds the interpreted profiling variant (`dotnet publish -c Release -p:CseAotProfile=true`: AOT profiler on,
   `AotProfiling.cs` compiled in);
2. runs `scenario.mjs` on it in Node, writes `aot.profile`;
3. rebuilds the normal Release bundle with both inputs. `Bridge.csproj` drops stale AOT bitcode when either input
   changes because the SDK's own up-to-date check ignores the profiles.

Commit the refreshed profiles together with the code change.

`scenario.mjs` is the whole coverage: every shape on the ground, on a mesh and on every other shape, a 2000-body pile,
triggers, CCD, kinematics, sleep/wake, all sweeps, character moves, removal. If you add a PhysicsBridge feature, add it
to the scenario too. Otherwise it stays interpreted in the release build.

It also covers a sphere overlapping more than 128 child triangles of a mesh with
0.08 m cells. This enters `MeshReduction.ReduceManifolds`' spatial-query branch
and its generic mesh thunks; coarse floor meshes never exercise those calls.
The smoke test runs this case unconditionally, along with stepping after SDF
chunk replacements. Mesh creation and replacement without subsequent steps do
not cover collision callbacks on the changed surface.

The recorder and smoke test also create 20,000 separated spheres in each of
four modes: static, awake, sleeping and kinematic. Three steps and sweeps at
early, boundary and final handles check that collision metadata survives
buffer growth. Handle creation must use `CollidableProperty.Allocate` before
writing new metadata; its indexers do not grow the underlying buffers.

Another 54 sphere sweeps check that a raised mesh remains the closest surface
when unrelated broadphase branches also contain the ground. They vary cast
length, radius and position before and after a step. The compound overlap
search receives displacement already integrated over the current time limit;
its tree traversal must apply that displacement once, over a unit interval.

## Checking a build

```bash
src/CSEngine/Modules/Physics/Bridge/Profiling/check-physics.sh            # smoke test of the published bundle
src/CSEngine/Modules/Physics/Bridge/Profiling/check-physics.sh 500,2000   # + ms/Step benchmark for those body counts
```

Both run in Node against a temporary decompressed copy of the AppBundle (`unpack-bundle.sh`). The
`Jiterpreter table N is not yet initialized` lines are Node-only noise.

Reference numbers (Node 20, x64), ms per `Step(1/60)`:

| bodies | interpreter | AOT (profiled) |
|-------:|------------:|---------------:|
|    500 |        18.4 |           1.25 |
|   2000 |        76.4 |           4.59 |
