// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Shared by the published-runtime smoke test, AOT recorder and browser worker. */
export function runMeshSweepScenario(P) {
	const all = -1;
	const q = [0, 0, 0, 1];
	const triangles = [
		20, 5, -10, 40, 5, -10, 40, 5, 10, 20, 5, -10, 40, 5, 10, 20, 5, 10,
		20, 5, -10, 40, 5, 10, 40, 5, -10, 20, 5, -10, 20, 5, 10, 40, 5, 10,
	];
	P.CreateWorld(0, 0, 0, 8, 1, false, 1, 2);
	try {
		P.AddStaticBody(P.AddBoxShape(400, 2, 400), 0, -1, 0, ...q, all, all, 1, 0);
		P.AddStaticBody(P.AddTriangleMeshShape(triangles, 1, 1, 1), 0, 0, 0, ...q, all, all, 2, 0);
		const box = P.AddBoxShape(1, 1, 1);
		for (let i = 0; i < 30; i++)
			P.AddStaticBody(box, -100 + i * 10, 20 + i % 3, 20, ...q, all, all, 100 + i, 0);
		let queries = 0;
		for (let step = 0; step < 2; step++) {
			if (step) {
				P.Step(1 / 60).dispose();
				P.GetLastOverlapEvents().dispose();
			}
			for (const [x, z] of [[27, -3], [30, 0], [33, 3]]) {
				for (const length of [20, 50, 100]) for (const radius of [0.1, 0.25, 0.5]) {
					P.SweepSphereCast(x, 20, z, 0, -1, 0, length, radius, all, all, 0);
					const hit = P.QueryResult();
					if (hit[0] !== 1 || hit[11] !== 2 || Math.abs(hit[10] - (15 - radius)) > 0.05)
						throw new Error(`Mesh sweep missed closest surface: step=${step} length=${length} radius=${radius} owner=${hit[11]}`);
					queries++;
				}
			}
		}
		return queries;
	} finally {
		P.DestroyWorld();
	}
}
