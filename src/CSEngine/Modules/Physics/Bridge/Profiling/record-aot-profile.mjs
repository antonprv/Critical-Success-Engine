// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
//
// usage: node record-aot-profile.mjs <unpacked profiling AppBundle> <output aot.profile>
// Runs scenario.mjs on the profiling build (-p:CseAotProfile=true) and writes the methods it executed.

import fs from "node:fs";
import { loadBridge, runFeatureScenario, runBenchmark, runStirredBenchmark, runChunkBenchmark, runDenseMeshScenario, runCapacityScenario, runMeshSweepScenario } from "./scenario.mjs";

const [bundle, output, mode] = process.argv.slice(2);
if (!bundle || !output || (mode !== undefined && mode !== "--functional-only")) {
	throw new Error("Usage: node record-aot-profile.mjs <AppBundle> <output> [--functional-only]");
}
const P = await loadBridge(bundle, {
	aotProfilerOptions: {
		writeAt: "Physics.Wasm.PhysicsBridge::StopAotProfile",
		sendTo: "Physics.Wasm.PhysicsBridge::ReceiveAotProfile",
	},
});

const { checks } = runFeatureScenario(P);
runMeshSweepScenario(P);
runDenseMeshScenario(P);
runCapacityScenario(P);
const failed = checks.filter(c => !c.ok);
for (const c of failed) console.error(`FAIL ${c.name} ${c.info}`);
if (failed.length > 0) process.exit(1);

if (mode !== "--functional-only") {
	// A big pile fills SIMD lanes and splits constraints over solver batches the small scene misses.
	runBenchmark(P, 2000, 60);
	// The stirred balls and chunk rebuilds exercise additional CCD and mesh paths.
	runStirredBenchmark(P, true, 60);
	runChunkBenchmark(P, 16, 20);
}

P.StopAotProfile();
const profile = Uint8Array.from(P.GetAotProfile());
if (profile.length === 0) {
	console.error("The runtime produced no AOT profile - is this the -p:CseAotProfile=true build?");
	process.exit(1);
}
fs.writeFileSync(output, profile);
console.log(`AOT profile: ${output} (${profile.length} bytes), scenario checks failed: ${failed.length}`);
