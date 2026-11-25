// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// What the perf harness (Run.mjs) measures. Each scenario is a scene of a project (Project: a .cseproject or a
// project folder, as CSE_PROJECT takes it; null = the Games Sample), opened with ?scene=<id>, played (Play) and
// optionally driven (Act) before the measurement.

/** The frame rate every scenario must reach on the target laptop. */
export const TargetFps = 600;

/**
 * Block O's gates: the average, the 1 % and 0.1 % lows, and no frame
 * longer than a 60 Hz one - in the measured windows and in the first seconds after the loading screen; the 1% low
 * within 10 fps of the average (the user's 5-10 fps target); the physics keeping
 * up with the clock (its simulated time at least 98 % of the real).
 */
export const Targets = { Fps: TargetFps, Low1: 300, Low1Gap: 10, Low01: 144, MaxFrameMs: 16.7, PhysicsRealtime: 0.98 };

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The perf suite project (src/Perf/PerfSuite): one scene per kind of load. */
const PerfSuite = resolve( dirname( fileURLToPath( import.meta.url ) ), "../../../Perf/PerfSuite" );

export const Scenarios = [
	{ Id: "empty", Project: PerfSuite, Scene: "empty", Description: "PerfSuite: a camera and nothing else - the engine's own cost per frame." },
	{ Id: "entities-10k", Project: PerfSuite, Scene: "entities-10k", Description: "PerfSuite: 10 000 static boxes, no physics - the cost per drawn entity (stands in for \"10 000 sprites\": the engine has no sprites yet)." },
	{ Id: "forward-plus-lights", Project: PerfSuite, Scene: "forward-plus-lights", Description: "PerfSuite: 256 moving coloured point lights over a floor and 100 boxes - Forward+ (clustered shading), CSRender's Auto lighting past eight lights." },
	{ Id: "static-100k", Project: PerfSuite, Scene: "static-100k", Description: "PerfSuite: one static mesh of 100 352 triangles." },
	{ Id: "physics-2000", Project: PerfSuite, Scene: "physics-2000", Description: "PerfSuite: 2 000 dynamic balls (CSPhysics) stirred by a kinematic paddle, so they stay awake." },
	{ Id: "physics-stress", Project: PerfSuite, Scene: "physics-stress", Series: { Count: 8, EveryMs: 250 }, Description: "PerfSuite: the physics under stress, to look at - 600 balls on boxes and triangle-mesh ramps, a paddle spinning at ~40 m/s at its tips, a block shuttling to and fro, small balls fired at 40 m/s at a wall 0.2 m thin; a series of pictures shows bursts, balls through the wall or sunk into a ramp." },
	{ Id: "interop", Project: PerfSuite, Scene: "interop", Description: "PerfSuite: TypeScript calls a C# component 500 times a frame through a contract, and it calls TypeScript 500 times back." },
	{ Id: "sdf", Project: PerfSuite, Scene: "sdf", Description: "PerfSuite: an SDF world baked at load, a hole moving through it (a dynamic edit, drawn by the GPU and felt by the physics), a pit dug every second (meshed in the SDF worker's pool, given to the physics), 200 balls landing on its chunks; the sun's shadows and the occlusion both ways." },
	{ Id: "sdf-dynamic", Project: PerfSuite, Scene: "sdf-dynamic", Series: { Count: 4, EveryMs: 250 }, Description: "PerfSuite: 4 dynamic edits (holes and blobs, 1.5 m) moving every frame through the SDF world, 200 balls falling into the holes and rolling over the blobs: drawn by the GPU's ray-marched hulls and cut chunks, remeshed for the physics alone." },
	{ Id: "sdf-dynamic-16", Project: PerfSuite, Scene: "sdf-dynamic-16", Series: { Count: 4, EveryMs: 250 }, Description: "PerfSuite: a stress test, 16 dynamic edits (the most there can be) moving every frame, all felt by the physics, 200 balls: the hulls' pixels add up." },
	{ Id: "sdf-grass", Project: PerfSuite, Scene: "sdf-grass", Description: "PerfSuite: splat grass over an SDF world, 200 balls stirred through it by a kinematic paddle, flattening the blades they roll over; a hole circling, felt by the physics." },
	{ Id: "sdf-splats", Project: PerfSuite, Scene: "sdf-splats", Description: "PerfSuite: SDF splats thrown at a wall (12 in flight as dynamic edits), each stuck where it lands as an edit (remeshed), the pile growing; every other one on its own layer." },
	{ Id: "sdf-push", Project: PerfSuite, Scene: "sdf-push", Description: "PerfSuite: three SDF cubes on rigid bodies, melting into the SDF floor as they slide, pushed by SDF balls a cannon fires at them (dynamic edits following bodies)." },
	{ Id: "sdf-breach", Project: PerfSuite, Scene: "sdf-breach", Description: "PerfSuite: carving SDF shots at one spot of an SDF wall: craters deepening until the shots drill through and fly on through the hole." },
	{ Id: "sdf-worm", Project: PerfSuite, Scene: "sdf-worm", Description: "PerfSuite: a worm of the SDF world growing over the floor (a curve of round cones, a real edit every 0.4 m), 60 balls rolling off it." },
	{ Id: "sdf-lod", Project: PerfSuite, Scene: "sdf-lod", Description: "PerfSuite: a 256 m SDF land meshed with five levels of detail (cells 0.25 m near, 4 m far), the camera flying round it: chunks split and merge all the time." },
	{ Id: "sdf-fractal", Project: PerfSuite, Scene: "sdf-fractal", Description: "PerfSuite: inside an inverted Mandelbulb (no bounds, nothing baked): the fractal meshed in the pool with five levels of detail as the camera circles the cave." },
	{ Id: "sdf-digging", Project: PerfSuite, Scene: "sdf-digging", Description: "PerfSuite: ten pits dug a second into the SDF world under 200 balls: remeshing in the pool, the renderer's volume sampled again, chunks swapped in the physics." },
	{ Id: "ui-heavy", Project: PerfSuite, Scene: "ui-heavy", Description: "PerfSuite: a UI document of 120 labels, all changed every frame from the game thread." },
	{ Id: "bouncing-ball", Project: null, Scene: "bouncing-ball", Description: "Blank template: a ball, the ground, a C# component (Games Sample)." },
	{ Id: "character-test", Project: null, Scene: "character-test", Description: "First Person template: a room with a ramp, platforms, crates, a trigger (Games Sample)." },
	{ Id: "coin-hunt", Project: null, Scene: "coin-hunt", Description: "Coin Hunt template: coins, a HUD document, C# and TypeScript calling each other (Games Sample)." },
	{ Id: "third-person", Project: null, Scene: "third-person", Description: "Third Person template: an arena with a follow camera (Games Sample)." },
	{ Id: "top-down", Project: null, Scene: "top-down", Description: "Top-Down template: an arena seen from above (Games Sample)." },
];

/** Planned scenarios the engine cannot run yet: in the report, not measured. */
export const Pending = [
	{ Id: "cstables", Description: "CSTables lookup micro-benchmark - CSTables is S6-01, not built yet." },
	{ Id: "keyframes-10k", Description: "10 000 keyframe tracks - keyframes are S6-10, not built yet." },
	{ Id: "bsp-map", Description: "A BSP map - the map compiler is S6-04, not built yet." },
	{ Id: "materials", Description: "A gallery of the engine's materials: PBR, skin, every URP preset - block O, stages 8.56-8.57, not built yet." },
	{ Id: "city-100k", Description: "A city of 100 000 objects with LODs, streamed meshes and textures and impostors far away - block O, stages 8.60-8.64, not built yet." },
	{ Id: "fractal-hires", Description: "The fractal in high resolution: clusters near, octahedral impostors far - block O, stage 8.65, not built yet." },
	{ Id: "electron", Description: "The same scenes in the Electron build - Electron game builds are S6-07, not built yet." },
];

/**
 * Chromium switches: no throttling of a page that isn't focused, the GPU even if Chromium distrusts it. No
 * --disable-frame-rate-limit / --disable-gpu-vsync: the page's ?uncapped doesn't draw on the display's clock
 * anyway, and with them Chromium's compositor spins a whole core (hundreds of thousands of tasks a second), taken
 * from the game's workers - the physics step was 11 ms with them, 8 without.
 */
export const UncappedFlags = [
	"--disable-background-timer-throttling",
	"--disable-renderer-backgrounding",
	"--disable-backgrounding-occluded-windows",
	"--ignore-gpu-blocklist",
	"--enable-gpu-rasterization",
	// a laptop with two GPUs: the discrete one (else the browser may pick the integrated)
	"--force_high_performance_gpu",
];
