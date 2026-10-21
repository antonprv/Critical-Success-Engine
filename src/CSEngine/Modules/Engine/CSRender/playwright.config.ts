// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineConfig, devices } from "@playwright/test";

// CSRender's pixel tests: the demo page (Demo/) drawn on each backend and
// compared with its reference pictures (E2E/__screenshots__/<backend>/).
// WebGL2 and WebGL1 in headless Chromium on SwiftShader (no GPU needed, the
// same pixels everywhere); WebGPU in a window on the real GPU (on Windows, or
// with E2E_WEBGPU=1 - headless Chromium has no WebGPU adapter). Pictures
// are made anew with `pnpm test:e2e --update-snapshots`.
const executablePath = process.env["E2E_CHROMIUM_PATH"];
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
const useWebGpu = process.env["E2E_WEBGPU"] === "1"
	|| process.platform === "win32";
const SwiftShader = [
	"--use-gl=angle",
	"--use-angle=swiftshader",
	"--enable-unsafe-swiftshader",
	"--ignore-gpu-blocklist",
	...( isRoot ? [ "--no-sandbox" ] : [] ),
];

/** A backend's project: its ?gpu= (and ?gl1ext=) in the page's address. */
const Backend = ( name: string, query: string, headless = true ) => ( {
	name,
	use: {
		...devices["Desktop Chrome"],
		viewport: { width: 640, height: 400 },
		deviceScaleFactor: 1,
		headless,
		query,
		launchOptions: {
			...( executablePath ? { executablePath } : {} ),
			args: headless
				? SwiftShader
				: [ "--ignore-gpu-blocklist", "--force_high_performance_gpu" ],
		},
	},
} );

export default defineConfig( {
	testDir: "E2E",
	snapshotPathTemplate: "{testDir}/__screenshots__/{projectName}/{arg}{ext}",
	timeout: 180_000,
	expect: { timeout: 120_000 },
	workers: 1,
	reporter: [ [ "list" ] ],
	use: { baseURL: "http://127.0.0.1:4179", trace: "retain-on-failure" },
	projects: [
		Backend( "webgl2", "gpu=webgl2" ),
		Backend( "webgl1", "gpu=webgl1" ),
		Backend( "webgl1-bare", "gpu=webgl1&gl1ext=none" ),
		...( useWebGpu ? [ Backend( "webgpu", "gpu=webgpu", false ) ] : [] ),
	],
	webServer: {
		command: "pnpm exec vite --port 4179 --strictPort",
		url: "http://127.0.0.1:4179",
		reuseExistingServer: false,
		timeout: 60_000,
	},
} );
