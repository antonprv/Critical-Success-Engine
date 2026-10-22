// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { defineConfig } from "vite";
import { ThreeAliases } from "../CSRender/ThreeAliases.ts";

// The demo page (`pnpm dev`, then http://127.0.0.1:5177/): meshes and the SDF
// world in one scene on CSRender, ray-marched or as the mesh tier.
export default defineConfig( {
	server: { host: "127.0.0.1", port: 5177, strictPort: true },
	// CSRender's three.js
	resolve: { alias: ThreeAliases() },
	build: {
		outDir: "../../../../Binaries/Modules/Engine/SDF",
	},
} );
