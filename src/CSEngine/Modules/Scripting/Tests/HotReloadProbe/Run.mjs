// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createReadStream, cpSync, existsSync, mkdtempSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, "../../../..");
const require = createRequire(join(engine, "Programs/Desktop/package.json"));
const { chromium } = require("@playwright/test");
const fixture = mkdtempSync(join(tmpdir(), "CSE-WasmHotReload-"));
const host = join(fixture, "Host");
console.log("PROBE_ROOT=" + fixture);
cpSync(join(here, "Delta"), join(fixture, "Delta"), { recursive: true });
cpSync(join(here, "Host"), host, { recursive: true });

function Dotnet(args) {
	const result = spawnSync("dotnet", args, { stdio: "inherit" });
	if (result.error) throw result.error;
	assert.equal(result.status, 0, "dotnet " + args[0] + " failed");
}

Dotnet(["run", "--project", join(fixture, "Delta/Delta.csproj"), "--", join(fixture, "deltas")]);
Dotnet([
	"publish", join(host, "Host.csproj"), "-c", "Debug", "-nologo", "-v:q",
	"-p:CseGameSdkPath=" + join(engine, "Modules/Scripting/Sdk/CSEngine.Game.targets"),
	"-p:CseGameBuildRoot=" + join(host, "Saved/Cache/Managed/Host.csproj"),
]);

const bundle = join(host, "Binaries/Scripts/Debug/net10.0/browser-wasm/AppBundle");
const mime = { ".js": "application/javascript", ".json": "application/json", ".wasm": "application/wasm" };
const server = createServer((request, response) => {
	const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
	response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
	response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
	if (pathname === "/") {
		response.setHeader("Content-Type", "text/html");
		response.end("<!doctype html><script>window.worker=new Worker('/probe-worker.js',{type:'module'});worker.onmessage=e=>window.result=e.data;worker.onerror=e=>window.result={error:e.message};</script>");
		return;
	}
	const file = pathname === "/probe-worker.js" ? join(host, "probe-worker.js")
		: pathname.startsWith("/deltas/") ? join(fixture, pathname.slice(1))
			: join(bundle, pathname.slice(1));
	const inside = relative(fixture, file);
	if (inside.startsWith("..") || !existsSync(file) || !statSync(file).isFile()) {
		response.statusCode = 404;
		response.end();
		return;
	}
	response.setHeader("Content-Type", mime[extname(file)] ?? "application/octet-stream");
	createReadStream(file).pipe(response);
});
let browser;
try {
	await new Promise((resolvePromise, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolvePromise);
	});
	browser = await chromium.launch({ headless: true });
	const page = await browser.newPage();
	page.on("console", message => console.log("BROWSER", message.type(), message.text()));
	page.on("pageerror", error => console.log("PAGE_ERROR", String(error)));
	await page.goto("http://127.0.0.1:" + server.address().port + "/");
	await page.waitForFunction(() => window.result !== undefined, {}, { timeout: 120000 });
	const result = await page.evaluate(() => window.result);
	console.log("WASM_HOT_RELOAD_RESULT=" + JSON.stringify(result));
	assert.deepEqual(result, { supported: true, result: [1, 2, 9, 12, 25, 30] });
	console.log("WASM_HOT_RELOAD_PROBE=PASS");
} finally {
	if (browser) await browser.close();
	server.closeAllConnections();
	server.close();
}
