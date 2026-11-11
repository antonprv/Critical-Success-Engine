// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
//
// usage: node check-physics.mjs <unpacked AppBundle> [benchmarkBodyCount]; CSE_STIRRED=1 also runs the stirred-balls
// benchmark (the perf stand's physics-2000) with the continuous pass on and off; CSE_CHUNKS=1 times rebuilding an SDF
// chunk (sdf-digging)
// Smoke test of a built PhysicsBridge (interpreted or AOT) plus an optional Step() benchmark.

import { loadBridge, runFeatureScenario, runBenchmark, runStirredBenchmark, runChunkBenchmark, runDenseMeshScenario, runCapacityScenario, runMeshSweepScenario } from "./scenario.mjs";

const [bundle, benchBodies] = process.argv.slice(2);
const P = await loadBridge(bundle);

console.log(`ok   ${runMeshSweepScenario(P)} mesh sweeps retain the closest surface across traversal branches`);
console.log(`ok   dense SDF mesh supports its sphere at y=${runDenseMeshScenario(P)}`);
runCapacityScenario(P);
console.log("ok   20000 static, awake, sleeping and kinematic spheres retain their collision data after growth");

const { checks } = runFeatureScenario(P);
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name} ${c.info}`);
const failed = checks.filter(c => !c.ok).length;
console.log(failed ? `${failed} of ${checks.length} checks FAILED` : `all ${checks.length} checks passed`);

// Collision callbacks on replaced terrain must work in the published WASM,
// even when the standalone mesh-build benchmark is not requested.
for (const cells of [16, 32]) {
	runChunkBenchmark(P, cells, 20);
	console.log(`ok   stepping after ${cells}-cell SDF chunk replacements`);
}

if (benchBodies) {
	for (const count of benchBodies.split(",").map(Number))
		console.log(`benchmark: ${count} bodies, ${runBenchmark(P, count).toFixed(3)} ms/step`);
}
if (process.env.CSE_STIRRED) {
	for (const continuous of [true, false]) {
		// CSE_SOLVE=iterations,substeps tries another solver setting (the engine's: 8,1)
		const [iterations, substeps] = (process.env.CSE_SOLVE ?? "8,1").split(",").map(Number);
		const { ms, fast, phases } = runStirredBenchmark(P, continuous, 300, iterations, substeps);
		console.log(`stirred 2000 balls, continuous ${continuous ? "on" : "off"}: ${ms.toFixed(2)} ms/step, ${fast.toFixed(0)} fast bodies a step`);
		console.log(`  ${Object.entries(phases).map(([name, value]) => `${name} ${value.toFixed(2)}`).join(", ")}`);
	}
}
if (process.env.CSE_CHUNKS) {
	for (const cells of [16, 32]) {
		const t = runChunkBenchmark(P, cells);
		console.log(`chunk of ${t.triangles} triangles: ${t.total.toFixed(3)} ms (build ${t.build.toFixed(3)}, swap ${t.swap.toFixed(3)}, surface ${t.surface.toFixed(3)}, remove ${t.remove.toFixed(3)})`);
	}
}
process.exit(failed ? 1 : 0);
