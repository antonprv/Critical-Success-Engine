/** @vitest-environment node */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer, loadConfigFromFile, type InlineConfig } from "vite";
import { expect, it } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const Here = dirname(fileURLToPath(import.meta.url));
const MonacoSetup = resolve(Here, "../../../../CSEngine/Modules/Editor/UIDesigner/Source/Code/MonacoSetup.ts");

it("serves the designer Monaco module and its workers from the editor", async () => {
	const loaded = await loadConfigFromFile(
		{ command: "serve", mode: "development" },
		resolve(Here, "../vite.config.ts"),
	);
	const config = loaded?.config;
	expect(config?.server?.fs?.allow?.some((entry) => entry.replaceAll("\\", "/").endsWith("Modules/Editor/UIDesigner"))).toBe(true);
	const server = await createServer({
		...config,
		configFile: false,
		logLevel: "silent",
		server: { ...config?.server, host: "127.0.0.1", strictPort: false, port: 0 },
	} as InlineConfig);
	await server.listen();
	try {
		const address = server.httpServer?.address();
		if (!address || typeof address === "string") throw new Error("The editor server has no port.");
		const origin = `http://127.0.0.1:${address.port}`;
		const moduleUrl = `/@fs/${MonacoSetup.replaceAll("\\", "/")}`;
		const moduleResponse = await fetch(origin + moduleUrl);
		const moduleText = await moduleResponse.text();
		expect(moduleResponse.status, moduleText.slice(0, 180)).toBe(200);
		expect(moduleResponse.headers.get("content-type")).toContain("javascript");
		const specs = [...moduleText.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1] ?? "");
		expect(specs.some((spec) => spec.includes("editor.worker.js?worker"))).toBe(true);
		for (const spec of specs) {
			const next = new URL(spec, origin + moduleUrl);
			const child = await fetch(next);
			expect(child.status, next.pathname).toBe(200);
		}
	} finally {
		await server.close();
	}
}, 60000);
