## Applied optimizations

What was found on the target laptop (Core i3-1215U, Intel UHD Graphics, 7.5 GB) and done about it. Numbers are frames
per second drawn with a new game state.

A correction first: the early "after" numbers of this work (11 000 fps for an empty scene, 8 000 for 100 000
triangles) were wrong. Frames were counted when a new game state **arrived** at the renderer, not when it was **drawn**;
while the GPU was busy, states arrived and were replaced without ever being shown. Since then `fresh` is counted in
`RenderScene` when a frame with a new state is drawn, and every number below is measured that way.

| # | Problem (how it was found) | Done | Where | Gain | Quality |
|---|---|---|---|---|---|
| 1 | Every scenario ran at 61 fps with 0.1 ms of work a frame: the render worker's requestAnimationFrame follows the display, Chromium's flags don't lift it (a plain page with the same flags drew 4 000+ fps) | `?uncapped`: the render loop is scheduled by a message to itself instead of requestAnimationFrame | `RenderScene.Uncap` | 61 -> over 600 | none |
| 2 | Uncapped, the loop redrew the same game state up to 14 000 times a second and the GPU process stalled for 100-130 ms every ~130 ms (a Chromium trace: `CrGpuMain` tasks of 130 ms, the worker waiting on them): commands piled up faster than the GPU ran them | the loop draws only when there is a new game state and sleeps otherwise (no spinning core); at most four frames in flight on the GPU (`fenceSync`, polled without blocking). Two were measured, three and four: the fence's status reaches a worker only between tasks, so two in flight left the GPU idle | `RenderScene.RunRenderLoop`, `Wake`, `GpuBusy`, `MaxFramesInFlight` | empty, 2 -> 4 in flight: 868 -> 1 690; 1 % low ~50 -> ~200 | at most 4 frames of input latency (~2.5 ms at 1 600 fps) |
| 3 | The perf counters themselves (see above) | `fresh` = frames drawn with a new game state; the draw loop's rate is reported apart | `RenderScene`, `Perf/Metrics.mjs` | honest numbers | - |
| 4 | Every frame the game logic sent every entity's pose (640 KB a frame for 10 000 entities, a new buffer each time) and the renderer moved every mesh | only poses that changed since the last frame are sent; the frame buffer is reused | `GameLogicRuntime.PostFrame`, `Transform.SentPose` | entities-10k logic 1.8 -> 0.8 ms | none |
| 5 | A mesh per entity: 10 000 boxes were ~9 000 draw calls and 39 ms of CPU a frame; 2 000 balls 12.5 ms | spheres, boxes, capsules and cylinders of one shape and size are one mesh of thin instances (per-instance matrix and colour, one draw call) | `PrimitiveBatch`, `EntityMeshRegistry` | entities-10k 25 -> 877; physics-2000 70 -> ~500 | none (white material x instance colour; e2e pixel tests unchanged) |
| 6 | 2 000 balls of 0.6 m were 5.4 million triangles: every sphere had 24 rings | a sphere's rings follow its size (8 at the least, 24 from 2.2 m) | `SphereSegments` | physics-2000: 5.4 M -> 0.8 M triangles, 315 -> 454 fps | small balls are less round up close |
| 7 | A busy UI (120 labels changed every frame) froze the page: hundreds of game frames a second each redid the DOM | changes of widgets are applied once per display frame on the page, the last one winning | `UiHostBridge` | ui-heavy: hang -> ~5 000 | none (the screen shows the newest text each frame) |
| 8 | C# and TypeScript calling each other: 1.7 ms a frame for 1 000 calls, pauses of 230 ms (garbage of every call on both sides) | requests and answers through pinned memory both runtimes share (one slot per depth; only a length crosses), reused writers on the TypeScript side, the contract's header written once, numbers read without boxing in C#, the implementation found once per entity | `SharedSlots`, `SlotCalls`, `ScriptBridge`, `MessagePackReader` | interop 70 -> ~800; a call 2.09 -> 1.38 us | none |
| 9 | The C# scripts never loaded in the browser: the game logic worker's `self.onmessage` made dotnet.js take it for a plain worker, and `create()` never settled | the worker listens with addEventListener (as the physics worker does) | `GameLogicWorker` | the C# components run | - |
| 10 | physics-2000 stayed GPU-bound with multisampling (MSAA 4x fills four samples a pixel of 2 000 overlapping balls) | FXAA (one pass over the finished frame) is the default; `?aa=msaa` and `?aa=off` remain | `RenderScene.UseFxaa`, `Antialias` | physics-2000: MSAA ~490, FXAA ~690, off ~780 | FXAA: slightly softer edges |
| 11 | The physics scene's paddle went through the balls (seen on screen, not in the numbers): a kinematic body that had stood still fell asleep, and the velocity and pose the engine gave it every step went into the sleeping island's data - it never woke, and its bounds in the broad phase stayed where it fell asleep. Bodies asleep under it were never touched | a velocity other than zero, or a pose that differs, given to a sleeping body wakes it (a body told the same pose every step still sleeps); the paddle is taller than the heap and the balls start a little off the grid (dropped exactly onto each other they stood in columns) | `PhysicsWorld.SetBodyPose`, `SetLinearVelocity`, `SetAngularVelocity` (C#), `PerfScenes` | the scene is a real load: ~980 balls awake | - |
| 12 | Chromium's `--disable-frame-rate-limit` / `--disable-gpu-vsync` made its compositor spin a whole core (870 000 tasks in 3 s); `?uncapped` doesn't need them (it doesn't draw on the display's clock) | the harness runs without them | `Perf/Run.mjs` | physics step under load 11.0 -> 8.1 ms (the CPU it was losing) | - |
| 13 | The game logic made 115 MB of garbage in 3 s of an empty scene (sampled with V8's heap profiler over CDP): minor GCs of 5-6 ms. The input snapshot for C# built every frame even without C# components; the action map looked up through a new string key, the codes of an action made anew (two arrays) and closures, several times per action per frame; `Set.clear()` of empty sets (V8 makes a new table); a fixed camera's look-at quaternion; a buffer copy of an empty frame | the map in force and the codes of an action are kept until they change; plain loops; the input snapshot is taken only if C# components will get it; the phase object is reused; sets are cleared only if not empty; a fixed camera keeps its pose while it stays put; an empty frame is one shared buffer | `InputSystem.Map`, `InputMap.Codes`, `InputService`, `GameLogicRuntime.RunScripts`, `FixedCamera`, `EmptyFrame` | logic garbage 115 -> 21 MB / 3 s; minor GCs in 3 s: 4 -> 2 | none |
| - | Tried and dropped: sending the camera only when it moves. Measured slower (entities-10k 983 -> 770 fps, six runs against two; why Babylon draws faster with the camera set every frame is not known) | - | - | - | - |
| 14 | The render loop: the time stamps of a closure's number variables were boxed at every frame; Babylon's own frame time monitor; the loop asked the GPU again and again while it was busy | stamps in a Float64Array; the monitor off; after 0.3 ms of asking, the loop sleeps 1 ms at a time | `RenderScene.RunRenderLoop`, `Uncap` | less garbage and CPU in the render worker | - |
| 15 | CSRender (`?renderer=csr`) on WebGPU held a scene of nothing at ~2 000 fps (Babylon on WebGL2: ~4 000): with four frames in flight the loop waited on the queue, and WebGPU says a frame is done some 2 ms after it is (sixteen in flight: 3 400; the same CSRender on WebGL2: 4 100) | uncapped, sixteen frames in flight on WebGPU, four on WebGL | `CsrWorkerScene`, `MaxFramesInFlight` | empty on WebGPU 2 033 -> 3 111 | uncapped only (the measuring mode): at the display's rate nothing queues up |
| 16 | CSRender's primitives: a mesh per entity would cost what it cost Babylon (row 5) | primitives of one shape and size are one InstancedMesh (`CsInstances`: poses written straight into its matrices, nothing allocated a frame, flushed once before a frame); spheres' segments by size as in row 6 | `CsInstances`, `CsrRegistry`, `CsScene.SphereSegments` | entities-10k on CSRender: 975 (Babylon 1 078) | none |
| 17 | sdf-digging on CSRender 319 fps (8.02: ~430): every pit dug sent the SDF volume's 3D textures to the GPU whole (Babylon sent the slices that changed) | the slices that came marked, and only they sent (`Data3DTexture.addLayerUpdate`; the WebGL backend taught to send them, `// CSE:`) | `SdfNodes.SetVolume`, three's `WebGLTextureUtils` | sdf-digging 319 -> 447 | none |
| 18 | CSRender after Babylon's removal (8.13c): empty 3 245 fps, static-100k 3 242 (8.02: 3 990 and 4 422), entities-10k 1 004 (1 077). Three causes: sixteen frames in flight were too few for WebGPU's late "done"; every frame sent all 10 000 instance matrices and colours to the GPU, the boxes standing still; and every frame walked all 10 000 entities three times (input, update, UI) for hooks none of their components has | 256 frames in flight on WebGPU; the instance pool sends only the slots that changed (one range) and the colours only if they did, a pose as it was costs nothing; the world keeps, per hook, the list of started components that have it of their own (gathered again only when something starts or is destroyed) | `MaxFramesInFlight`, `CsInstances.Flush`, `EntityWorld.ForEachComponent` | empty 3 245 -> 4 853, static-100k 3 242 -> 5 090, entities-10k 1 004 -> 1 838 (logic 1.1 -> 0.5 ms), physics-2000 927 -> 1 615, ui-heavy 1 996 -> 3 370, coin-hunt -> 4 576 | up to 256 frames of input latency when uncapped (~50 ms at 5 000 fps; at the display's rate nothing queues) |

CSRender against Babylon (8.12, this laptop, `--params renderer=csr`; WebGPU unless said): physics-2000 +2 %,
bouncing-ball -1 %, character-test +11 %, coin-hunt +18 %, third-person +25 %, top-down +1 %; 🔴 empty -22 % (3 111;
on WebGL2 +7 %), 🔴 static-100k -26 % (3 276; on WebGL2 -3.5 %), 🔴 entities-10k -10 % (975; WebGL2 959), 🔴 interop
-11 % (647; WebGL2 715), 🔴 ui-heavy -16 % (2 002; WebGL2 1 429, noisy). Every one is above 600 fps. The bottleneck of
the red ones: WebGPU's per-frame submission at thousands of fps (empty, static-100k), and the upload of 10 000 poses a
frame - the whole instance buffer, 640 KB (entities-10k); interop and ui-heavy draw nothing new and share the CPU with
the render worker's faster loop. Next step: 8.15 (batching and the frame's submission: only the changed ranges of the
instance buffer, render bundles on WebGPU).

The SDF world on CSRender against Babylon (8.13a, this laptop, one run of 3 s each, noisy): sdf 674 (Babylon 360),
sdf-dynamic 1 076 (684), sdf-push 1 811 (780), sdf-breach 1 040 (630), sdf-worm 1 110 (891), sdf-lod 790 (644),
sdf-fractal 1 811 (193; meshed, the tier-B formula comes in 8.13b), sdf-splats 738 (472); 🔴 sdf-dynamic-16 593 (534),
🔴 sdf-grass 323-328 (230), 🔴 sdf-digging 309 (Babylon stopped answering in that run). The occluder spheres (the
meshes darkening the world: a loop of sixteen in the chunks' fragments) cost 10-15 % (sdf 774 -> 662-687 over three
runs). The bottleneck of the red ones: sdf-grass - the CPU's flattening map (200 balls pressed, the map encoded and
uploaded at 60 Hz: 3.6 ms of the render worker's frame); sdf-digging - remeshing ten pits a second and the volume sent
again whole; sdf-dynamic-16 - sixteen hulls marching their pixels at full resolution. Next step: 8.13b (the
checkerboard and the cone march for the hulls), 8.15 (the flattening on the GPU, the volume's changed slices only).

What is left, measured and understood:

- **The physics step** (~980 awake balls in contact, 8 solver iterations): 4.7 ms on a performance core, 8.1 ms on an
  efficiency core (Node, the same bundle), 6 ms in the browser at 60 fps and 8 ms uncapped (the GPU and the other
  workers share the CPU's power budget). A profile with function names (`--profiling-funcs`) shows solver 44 %, collision
  detection 38 %, the interpreter 1.4 % (the AOT profile covers the hot path); the same scene on desktop .NET with AVX2
  takes 2.5 ms for 2 000 awake bodies. `-O3` instead of `-Oz` for the native code gave nothing (4.6 vs 4.7 ms). Four
  solver iterations instead of eight would save 22 % and cost stiffness in every game, so it is not done silently.
- **1 % low** (~220 fps, a frame of ~4.5 ms in 100): what remains are worker tasks of ~5 ms with no script in them (V8's
  own work, or the thread moved by the OS) and the rarer minor GCs. Every scenario's 1 % low is still above 120 fps.

Upscaling was not needed.

## 2026-10-30: reading pinned physics poses (infrastructure, not a speedup)

Complete direct snapshots now have reusable dense record indices by pose slot.
The pinned-window reader checks both endpoints' entity id, motion version and
first accepted raw step, then writes lerp/nlerp into a supplied pose array.
Reset, failure, gaps and absent bodies cannot produce a clamped or stale pose.
Visible poses still come from GameLogic; applying direct samples together with
a retained fallback remains to be implemented.

Core: 943 tests, 82 files, 100% coverage. Full normal harness: 24 scenes, 3 x 4 s,
2 s warm-up, physicsSnapshots=1, RTX 4070 / WebGPU, no page/worker errors. Every
scene still misses hitch gates; sdf 565 fps, sdf-grass 342.3 and sdf-digging 172.8
also miss 600 fps. Historical baseline regressions are not a matched comparison.

Saved-build controls align all 48 runtime files (publishing changed seven script
runtime files). At equal CPU clocks: physics-2000 1684.7 -> 1709.6 fps (48%),
physics-stress 4976.5 -> 4923.3 (56%), interop 1806.3 -> 1762.8 (68%). A first
stress comparison, 5357.6 -> 4923.3 at 57% -> 56%, was -8.1%; the old build's
repeat at 56% fell to 4976.5, so that regression did not reproduce. These are
checks of reception/indexing; WritePose is not yet called by rendered frames.
SDF controls retain large clock/run variance, including a bad digging repeat
at 148.6 fps; their remaining limits and profiler work are in section 0.

Evidence, every attempt and viewed physics frames:
%TEMP%/cse-pose-reader-20261030; logs %TEMP%/cse-direct-sampling-*.log.

## 2026-10-31: experimental direct physics pose application

The early measurements in this entry used end-of-window sampling. Saturated
channels are incomplete; they cannot establish complete-window acceptance.
The collection fix and final evidence are recorded below.

`physicsSnapshots=apply` samples the pinned interval after GameLogic deltas and
before releasing its lease. Confirmed bindings use a dense slot list. The reader
selects the two snapshots once per frame and checks both body identities, motion
versions and accepted time boundaries. Its arrays and readers are reused.
A separate latest GameLogic pose restores coverage loss, cancellation or failure,
even without a new pose delta. Loading glTF models retain their fallback until
ready; slot reuse cannot restore a previous owner's pose.

The default and `physicsSnapshots=1` still draw GameLogic poses. Application is
experimental: the original implementation regressed physics-2000 to 1061.7 fps
and physics-stress to 3020.7. Selecting the interval once and separating the hot
Float64Array fallback copy from cold JS-array spawn initialization reduced its
cost, but did not make it an accepted optimization. Earlier profiles and all
candidates remain in %TEMP%/cse-direct-apply-20261030.

Resumed Core baseline: 958 tests, 82 files, 100% coverage (89.16 s). The early
E builds retain the same 48 runtime files per project, verified by SHA-256.
Full receive-only harness: 24 scenes, 3 x 4 s, 2 s warm-up, RTX 4070 / WebGPU,
no page/worker errors. All 24 still miss hitch gates. Below 600 fps:

| Scenario | fps / CPU clock, % | 1% / 0.1% low | longest / start, ms |
|---|---:|---:|---:|
| sdf-dynamic-16 | 581.5 / 40 | 60.3 / 32.1 | 46.945 / 29.005 |
| sdf-grass | 370.1 / 66 | 100.7 / 79.6 | 12.565 / 35.850 |
| sdf-lod | 564.3 / 63 | 73.3 / 42.8 | 27.085 / 104.755 |
| sdf-digging | 256.2 / 40 | 35.9 / 31.1 | 32.205 / 68.550 |

The harness exits 1 for historical baseline comparisons of grass, LOD and digging;
their clocks are not matched. These results do not establish a new regression
against that baseline. Evidence: resume-full-* in the same TEMP folder.

The final F candidate selects the fallback mode once per batch and restores the
ordinary receive loop separately, including its direct pool call. Final version-3
controls use complete windows, 3 x 4 s and a 2 s warm-up, without diagnostic flags:

| Scenario | A fps / CPU, % | F fps / CPU, % | A 1% / 0.1% low | F 1% / 0.1% low |
|---|---:|---:|---:|---:|
| entities-10k | 2982.2 / 59 | 3084.4 / 61 | 470.1 / 168.8 | 503.0 / 163.2 |
| forward-plus-lights | 4169.1 / 56 | 4547.1 / 60 | 442.0 / 163.0 | 489.0 / 158.4 |
| physics-2000 | 1820.8 / 51 | 1968.2 / 50 | 327.8 / 134.6 | 313.1 / 136.6 |

No speedup is claimed: clocks vary, and the light scene still lacks a strict
same-clock pair. The final full F run also measures entities-10k at 3073.5 fps /
60% and physics-2000 at 1997.9 / 52%. Evidence: sampling3-A-* and
sampling3-F-control-*; the candidate is not accepted as a completed optimization.

Application remains expensive: physics-2000 1312.5 fps / 57% (lows 339.6 / 144.1),
physics-stress 3594.3 / 62% (521.4 / 166.7), interop 1829.7 / 70% (503.4 / 183.0).
Their longest/start frames are 8.770/28.330, 13.330/13.740 and 9.640/12.210 ms.
The clocks differ from the default path, so these are not exact regression
percentages. The first scene reports 2000 active direct bodies, 48,370,000 applied
poses and 16,000 restorations: the experimental path really runs. It remains off
by default. Evidence: sampling3-F-apply-*.

The final WebGPU QA passes eleven states through actual MessageChannel transfers
and a delayed glTF: fallback, direct, gap, teleport, pending, loaded, model-direct,
model-gap, sleeping, failure and reused slot. All eleven PNGs were viewed; pixel
position/colour checks pass, no errors. The orange mesh moves right for direct
poses and left for fallback; the reused slot gets the new blue mesh's own pose.
The apply physics-2000 screenshot and all nine stress frames were viewed too:
paddle and blue block move; some balls leave the arena in ordinary mode as well.
These images do not establish CCD correctness. Evidence: qa-resume-20261031 and
sampling3-F-apply-screens in the same TEMP folder.

## 2026-10-31: rejected direct quaternion read candidate

Dev CPU profiling of physics-2000/apply sampled 512.6 ms under
ApplyPhysicsPoses: WriteBoundPose 153.1 ms, NlerpInto 117.3 ms, instance
matrices 66.8 ms and the two SetPose layers 60.8 ms. This identifies a candidate;
profiling overhead makes its fps unsuitable for acceptance. A separate allocation
profile did not put the direct reader among the top sixteen sites; it does not
prove zero allocation. The resumed Core baseline passes 964 tests, 83 files,
100% coverage (85.72 s).

Candidate G reads the two immutable snapshot quaternions directly and computes
the same shortest-arc nlerp locally. It removes eight scratch writes/reads and
one call per interpolated body, plus 64 retained bytes per reader (128 bytes for
two leases). Authorization, bounds, sleeping poses and the independent fallback
are unchanged. The shared Quat and default GameLogic path are unchanged.
Sixteen differential cases, including negative dots, antipodes and nonzero
output offsets, match Quat.NlerpInto exactly. Targeted tests pass 51/51 with
100% of the three reader/window files; full Core passes 965/965, 83 files,
100% (83.73 s). Types, lint and formatting pass; previous lint warnings remain.

Production controls use samplingVersion 3, three four-second windows, two-second
warm-up, RTX 4070 / WebGPU and physicsSnapshots=apply. Each build has the same
48 runtime hashes per project. Served Core/.perf HTML hashes match the saved
F (891ac4ca… / 3794f130…) and G (6042dcf2… / 6a24c04c…) builds.

| Run | Scene | fps / CPU clock, % | 1% / 0.1% low | longest / start, ms |
|---|---|---:|---:|---:|
| F1 | physics-2000 | 1380.2 / 59 | 399.3 / 162.9 | 7.595 / 35.490 |
| G1 | physics-2000 | 1431.1 / 59 | 393.9 / 153.2 | 8.005 / 47.480 |
| F1 | physics-stress | 3722.9 / 63 | 565.4 / 192.2 | 8.030 / 12.365 |
| G1 | physics-stress | 3879.4 / 65 | 532.1 / 159.7 | 17.265 / 16.370 |
| F1 | interop | 1881.0 / 72 | 536.1 / 177.4 | 11.055 / 11.760 |
| G1 | interop | 1836.4 / 71 | 538.2 / 166.0 | 10.345 / 12.045 |
| F2 | physics-2000 | 1355.6 / 60 | 407.7 / 165.0 | 11.930 / 42.435 |
| G2 | physics-2000 | 1147.8 / 53 | 267.2 / 126.7 | 9.055 / 31.145 |
| F2 | physics-stress | 3386.0 / 63 | 521.3 / 175.1 | 12.515 / 13.215 |
| G2 | physics-stress | 3262.4 / 64 | 505.2 / 171.2 | 9.195 / 11.805 |
| F2 | interop | 1824.4 / 72 | 551.9 / 180.7 | 9.050 / 10.975 |
| G2 | interop | 1796.9 / 64 | 298.8 / 111.9 | 11.800 / 5.840 |
| G3 | physics-2000 | 1303.2 / 57 | 343.4 / 135.6 | 11.045 / 45.165 |
| F3 | physics-2000 | 1321.8 / 59 | 386.6 / 147.6 | 9.830 / 30.440 |

The same-clock F1/G1 pair improves the average 3.7%, without improving lows.
Repeated pairs have different clocks and substantial scatter. No repeatable fps
gain or hitch-gate acceptance is claimed. G is rejected: the full F/apply control
shows sdf-dynamic 615.1 fps / 44% against G's 483.2 / 43%, and sdf-dynamic-16
564.6 / 42% against G's 400.7 / 43%. The clocks are close, the observed losses
are well above 5%, and their cause is not isolated. A small physics-2000 gain
does not establish safety across scenes. The original shared-nlerp reader is
restored; the differential test and profiling evidence are retained.
All attempts are retained, including
the lower-clock G2. Evidence: %TEMP%/cse-direct-apply-20261030/nlerp-*,
DevF/G-builds.json, Trace-2026-10-31T05-35-01-691Z* (CPU),
Trace-2026-10-31T05-41-07-225Z* (allocation), and
%TEMP%/cse-direct-next-*.log.

The full G/apply run completes all 24 scenes with no page/worker errors or
saturated reads. All 24 still miss hitch gates; exit 1 also reports comparisons
against the historical baseline, whose collection method, clocks and flags
differ. That baseline is not a code regression control for this change.

| Below 600 fps | fps / CPU, % | 1% / 0.1% low | longest / start, ms |
|---|---:|---:|---:|
| sdf | 322.5 / 34 | 48.9 / 27.3 | 36.610 / 45.095 |
| sdf-dynamic | 483.2 / 43 | 68.2 / 60.1 | 17.495 / 28.645 |
| sdf-dynamic-16 | 400.7 / 43 | 80.2 / 60.0 | 16.700 / 24.980 |
| sdf-grass | 349.8 / 64 | 112.2 / 85.1 | 11.755 / 30.845 |
| sdf-digging | 189.3 / 28 | 30.0 / 22.6 | 44.200 / 62.225 |

Physics-2000 is 1325.4 fps / 56%, lows 296.4 / 149.4, longest/start
11.190/35.540 ms, physics/real time 0.877. It still fails physics timing.
All 32 full-run PNGs were viewed, including nine stress frames and five demos.
The paddle turns and blue block moves; SDF cuts, splats, grass and dug terrain
are visible, demos retain their character/HUD. This does not prove CCD or the
exact first-visible-frame startup boundary. Evidence: nlerp-G-full-*.

The full F/apply control also completes 24/24 without errors or saturated reads,
with the same parameters and no new screenshots. All 24 miss gates; the command
exits 1 for historical baseline comparisons. Physics-2000 is 1352.9 fps / 59%,
lows 334.8 / 158.0, longest/start 7.815/39.480 ms, physics/real time 0.947.
It does not pass the physics timing gate either. Below 600 fps in retained F:

| Scenario | fps / CPU, % | 1% / 0.1% low | longest / start, ms |
|---|---:|---:|---:|
| sdf | 542.7 / 45 | 73.9 / 40.7 | 25.020 / 38.390 |
| sdf-dynamic-16 | 564.6 / 42 | 85.6 / 64.4 | 16.820 / 39.175 |
| sdf-grass | 325.0 / 60 | 106.8 / 81.2 | 12.320 / 38.975 |
| sdf-digging | 188.6 / 27 | 25.6 / 21.9 | 45.610 / 69.850 |

Worm also differs substantially (F 1898.0 / 52%, G 1126.1 / 55%) and LOD
falls from 686.8 / 72% to 622.1 / 73%. These concerns are unresolved, despite
passing functional checks. Other clock-mismatched comparisons are not treated
as measured gains or exact regression percentages. Evidence: nlerp-F-full-apply-*;
section 0 records current bottlenecks and follow-up profiling for the red scenes.

DevG's CPU profile samples 502.4 ms over 1322 ApplyPhysicsPoses calls:
WriteBoundPose 274.25 ms, SetPose 149.33 ms and ApplyPhysicsPoses self 78.80 ms.
The separate nlerp label disappears; this does not demonstrate a lower combined
cost at comparable clocks. Trace-2026-10-31T06-22-01-244Z* is retained with
DevG-builds.json and rejected-G-PhysicsPoseFrame.ts.
G's WebGPU QA passes eleven transferred-snapshot/delayed-glTF states, including
the interpolated 45-degree rotation for both the pooled cube and loaded model.
All eleven PNGs were viewed: the direct orange cube is right and rotated,
fallback is left with its original rotation, and the new blue owner uses its
own pose. No errors; evidence: qa-G and cse-direct-next-G-qa.log. G remains
rejected. Source and served production/development builds are restored to F/DevF.
After restoration, full Core passes 965/965, 83 files, 100% coverage (61.82 s);
cse-direct-next-final-F-core.log. The retained test is unchanged from the version
that passed types, lint and formatting. Production source has no diff from F.

## 2026-10-31: complete performance windows

PerfSamples retains 16,384 values per channel. Reading only at a window's end
could overwrite early frames and hitches, including in four-second windows.
Phase channels fill faster than rendered frames: a four-second static-100k
window contains 33,130-39,020 logic samples and 99,643-117,305 C# phase samples.

Sampling version 3 drains all worker rings throughout startup and measured
windows, waiting 50 ms between reads. A saturated read fails the scenario.
All chunks are retained; percentile calculation happens after collecting all
windows, so sorting cannot delay the next drain. CPU clock is averaged over
collection only, excluding sorting and screenshots. JSON records the version,
interval and per-window logicSamples/csharpSamples.

The 250 ms candidate caught a saturated C# channel in static-100k, including
after startup was changed to drain every worker. The first full attempt was
stopped; its log and partial artifacts remain marked aborted. The 50 ms
candidate passes that scene and retains 19,024-20,544 rendered frames per window.
Its 4802.9 fps, 384.2 / 119.0 lows and 20.040 / 13.615 ms longest/start frames
still miss hitch gates. These are measurement corrections, not engine gains.

Core: 964 tests, 83 files, 100% coverage (85.90 s); types and lint pass.
Tests retain an early 40 ms frame among 25,000 collected frames, reproduce
actual ring overwrite with PerfSamples, reject saturated reads and preserve
worker errors. A focused run passes 14 tests with 100% Sampling.mjs coverage.
Evidence: %TEMP%/cse-direct-apply-20261030/sampling3-* and
%TEMP%/cse-direct-apply-sampling3-*.log. Final status stays in section 0.

Final full default-path run with version 3: all 24 scenes, no page/worker errors
or saturated reads. All 24 still miss hitch gates. The command exits 1 for the
historical grass/LOD/digging baseline, which uses another collection method and
unmatched CPU clocks. It is not a matched code regression comparison.

| Below 600 fps | fps / CPU, % | 1% / 0.1% low | longest / start, ms |
|---|---:|---:|---:|
| sdf | 517.4 / 44 | 67.1 / 42.8 | 23.680 / 38.740 |
| sdf-grass | 358.3 / 63 | 98.6 / 79.5 | 12.580 / 30.900 |
| sdf-digging | 233.5 / 28 | 29.5 / 27.0 | 36.970 / 79.410 |

See sampling3-F-full-* for the full report, every window and screenshots. The
three SDF pictures and the five Games Sample pictures were viewed: scenes and
HUD render, terrain cuts/grass/dug areas are visible. This does not close their
performance gates; exact timer attribution still needs a trace.
