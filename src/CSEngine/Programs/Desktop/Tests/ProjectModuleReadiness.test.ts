// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import {
	ReadModuleReadiness, RetryModuleReadiness,
} from "../Source/Main/ProjectModuleReadiness";

async function WithServer(
	listener: RequestListener,
	test: (url: string) => Promise<void>,
): Promise<void> {
	const server = createServer(listener);
	try {
		await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
		await test("http://127.0.0.1:" + (server.address() as AddressInfo).port + "/");
	}
	finally {
		server.closeAllConnections();
		server.close();
	}
}

it.each([
	[202, { state: "preparing" }, { state: "preparing" }],
	[200, { state: "ready" }, { state: "ready" }],
	[500, { state: "failed", error: "missing import" }, { state: "failed", error: "missing import" }],
] as const)("reads the fixed module readiness endpoint: %s", async (code, body, expected) => {
	await WithServer((request, response) => {
		expect(request.url).toBe("/__cse/modules-ready");
		expect(request.method).toBe("GET");
		response.statusCode = code;
		response.setHeader("Content-Type", "application/json; charset=utf-8");
		response.setHeader("Cache-Control", "no-store");
		response.end(JSON.stringify(body));
	}, async url => expect(await ReadModuleReadiness(url)).toEqual(expected));
});

it.each([
	[200, { state: "preparing" }],
	[202, { state: "ready" }],
	[500, { state: "ready" }],
	[200, { state: "failed", error: "x" }],
	[500, { state: "failed", error: "x".repeat(2049) }],
	[200, { state: "unknown" }],
	[200, null],
] as const)("rejects an invalid module readiness response: %s / %j", async (code, body) => {
	await WithServer((_request, response) => {
		response.statusCode = code;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(body));
	}, async url => expect(ReadModuleReadiness(url)).rejects.toThrow("invalid"));
});

it("rejects a failed response without JSON and does not follow redirects", async () => {
	let requests = 0;
	await WithServer((_request, response) => {
		requests++;
		response.writeHead(302, { Location: "/other" }).end();
	}, async url => expect(ReadModuleReadiness(url)).rejects.toThrow());
	expect(requests).toBe(1);
});

it("rejects oversized JSON before parsing", async () => {
	await WithServer((_request, response) => {
		response.statusCode = 500;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ state: "failed", error: "x".repeat(9000) }));
	}, async url => expect(ReadModuleReadiness(url)).rejects.toThrow("too large"));
});

it("retries only through the fixed POST control endpoint", async () => {
	await WithServer((request, response) => {
		expect(request.url).toBe("/__cse/modules-ready/retry");
		expect(request.method).toBe("POST");
		response.statusCode = 202;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ state: "preparing" }));
	}, async url => expect(await RetryModuleReadiness(url)).toEqual({ state: "preparing" }));
});

it.each([
	{ state: "preparing" },
	{ state: "ready" },
	{ state: "failed", error: "the other window owns this attempt" },
] as const)("joins a retry already accepted by another editor window: $state", async body => {
	await WithServer((request, response) => {
		expect(request.url).toBe("/__cse/modules-ready/retry");
		expect(request.method).toBe("POST");
		response.statusCode = 409;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(body));
	}, async url => expect(await RetryModuleReadiness(url)).toBeNull());
});

it("rejects a malformed concurrent retry response", async () => {
	await WithServer((_request, response) => {
		response.statusCode = 409;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ state: "unknown" }));
	}, async url => expect(RetryModuleReadiness(url)).rejects.toThrow("invalid"));
});


it.each([
	[202, { state: "preparing", error: "unexpected" }],
	[200, { state: "ready", error: "unexpected" }],
	[500, { state: "failed" }],
	[500, { state: "failed", error: 42 }],
] as const)("rejects an invalid module readiness error shape: %s / %j", async (code, body) => {
	await WithServer((_request, response) => {
		response.statusCode = code;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(body));
	}, async url => expect(ReadModuleReadiness(url)).rejects.toThrow("invalid"));
});

it.each([
	[202, { state: "ready" }],
	[202, { state: "preparing", error: "unexpected" }],
	[409, { state: "preparing", error: "unexpected" }],
	[409, { state: "ready", error: "unexpected" }],
	[409, { state: "failed" }],
	[409, { state: "failed", error: "x".repeat(2049) }],
	[202, null],
] as const)("rejects an invalid module retry response: %s / %j", async (code, body) => {
	await WithServer((_request, response) => {
		response.statusCode = code;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(body));
	}, async url => expect(RetryModuleReadiness(url)).rejects.toThrow("invalid"));
});


it.each([
	[409, "preparing"],
	[409, null],
] as const)("rejects a non-object retry payload: %s / %j", async (code, body) => {
	await WithServer((_request, response) => {
		response.writeHead(code, { "Content-Type": "application/json" });
		response.end(JSON.stringify(body));
	}, async url => expect(RetryModuleReadiness(url)).rejects.toThrow("invalid"));
});

it("rejects a non-object readiness payload", async () => {
	await WithServer((_request, response) => {
		response.writeHead(200, { "Content-Type": "application/json" });
		response.end(JSON.stringify("ready"));
	}, async url => expect(ReadModuleReadiness(url)).rejects.toThrow("invalid"));
});
