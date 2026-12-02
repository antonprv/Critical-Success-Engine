# C# WASM method-body Hot Reload feasibility probe

From the engine checkout, with the pinned CSE toolchain, .NET 10 wasm-tools and Playwright Chromium installed:

```powershell
node src/CSEngine/Modules/Scripting/Tests/HotReloadProbe/Run.mjs
```

The runner copies only fixture sources into a fresh OS temporary directory, builds a Debug host using the actual
CSE Game SDK, and uses the installed SDK's Roslyn to emit a baseline assembly and two sequential metadata/IL/PDB
deltas. The real Chromium Worker creates the WASM runtime with modifiable debug assemblies, loads a counter
once, caches its instance delegate, and applies both deltas. Expected sequence: 1, 2, 9, 12, 25, 30.
No page navigation, object recreation, native-code detours or foreign binaries are used.

This is a capability regression, not the production hot-reload transport or editor workflow. It does not yet
cover the actual game's compiled baseline, lifecycle/physics frame boundary, structural changes, validation of
complex method edits, game assembly registration, TS/JS, toast acknowledgement or Release/AOT.
The runner prints the fixture path and leaves its evidence for inspection. Its server and browser close in finally.
