// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { ReadCompileStatus } from "../Source/Main/ProjectCompileStatus";

const Valid = { state: "ready", revision: 2, completed: 2, successful: 2, error: null };

async function WithServer(listener: RequestListener, test: (url: string) => Promise<void>): Promise<void> {
	const server = createServer(listener);
	try {
		await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
		await test("http://127.0.0.1:" + (server.address() as AddressInfo).port + "/");
	} finally { server.closeAllConnections(); server.close(); }
}

it("reads bounded JSON, using the fixed endpoint and GET", async () => {
	await WithServer((request, response) => {
		expect(request.url).toBe("/__cse/scripts-status");
		expect(request.method).toBe("GET");
		response.setHeader("Content-Type", "application/json; charset=utf-8");
		response.write(JSON.stringify({...Valid, error: "x".repeat(4096)}).slice(0, 40));
		response.end(JSON.stringify({...Valid, error: "x".repeat(4096)}).slice(40));
	}, async url => expect(await ReadCompileStatus(url)).toEqual({...Valid, error: "x".repeat(4096)}));
});

it.each([
	null, {...Valid, state: "unknown"}, {...Valid, revision: -1}, {...Valid, revision: 1.5},
	{...Valid, completed: 1}, {...Valid, revision: 1}, {...Valid, error: 1},
	{...Valid, error: "x".repeat(4097)},
])("rejects malformed or inconsistent status %j", async status => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(status));
	}, async url => { await expect(ReadCompileStatus(url)).rejects.toThrow("invalid"); });
});

it.each([[500, "application/json"], [200, "text/html"], [204, "application/json"], [200, null]] as const)(
	"rejects non-JSON or failed response %s / %s", async (code, type) => {
		await WithServer((_request, response) => {
			response.statusCode = code;
			if (type) response.setHeader("Content-Type", type);
			response.end(JSON.stringify(Valid));
		}, async url => { await expect(ReadCompileStatus(url)).rejects.toThrow("did not return JSON"); });
	},
);

it("rejects oversize bodies before parsing", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end("x".repeat(32769));
	}, async url => { await expect(ReadCompileStatus(url)).rejects.toThrow("too large"); });
});

it("does not follow redirects", async () => {
	let requests = 0;
	await WithServer((_request, response) => {
		requests++;
		response.writeHead(302, { Location: "/other" }).end();
	}, async url => { await expect(ReadCompileStatus(url)).rejects.toThrow(); });
	expect(requests).toBe(1);
});

it("times out even when a response keeps its socket open", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.write("{");
	}, async url => { await expect(ReadCompileStatus(url)).rejects.toThrow(); });
});
