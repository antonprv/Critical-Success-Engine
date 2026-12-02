// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// This small CommonJS entry keeps Node's worker bootstrap independent from
// the ESM Vite process; the actual compiler remains in the shared TS module.
const { parentPort, workerData } = process.getBuiltinModule(
	"node:worker_threads",
);

async function Run() {
	try {
		const { ProjectScriptCatalog } = await import("./ProjectScriptCatalog.ts");
		const entries = ProjectScriptCatalog(
			workerData.project, workerData.installed, workerData.rules,
		);
		parentPort.postMessage( { ok: true, entries } );
	}
	catch ( error ) {
		parentPort.postMessage( {
			ok: false,
			error: {
				message: error instanceof Error ? error.message : String( error ),
				stack: error instanceof Error ? error.stack : undefined,
			},
		} );
	}
}

void Run();
