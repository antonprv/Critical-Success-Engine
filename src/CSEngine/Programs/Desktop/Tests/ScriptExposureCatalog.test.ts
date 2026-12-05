// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { ReadScriptCatalog } from "../Source/Main/ProjectScriptCatalogStatus";

const Entry = {
	Name: "CNew", File: "/game/Source/New.ts", Path: "Source/New.ts",
	Export: "CNew", Module: "Game", Text: "export class CNew extends CComponent {}",
};
const Ready = {
	state: "ready", revision: 1, completed: 1, successful: 1,
	error: null, entries: [Entry],
};
const ManagedAbsent = {
	state: "absent", revision: 0, completed: 0, successful: 0,
	error: null, catalog: null,
};

async function Read(status: unknown): Promise<unknown> {
	let result: unknown;
	const listener: RequestListener = (_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ status, managed: ManagedAbsent }));
	};
	const server = createServer(listener);

	try {
		await new Promise<void>(resolve => {
			server.listen(0, "127.0.0.1", resolve);
		});
		const port = (server.address() as AddressInfo).port;

		result = await ReadScriptCatalog(
			"http://127.0.0.1:" + port + "/",
		);
	} finally {
		server.closeAllConnections();
		await new Promise<void>(resolve => server.close(() => resolve()));
	}
	return result;
}

it("preserves canonical exposed field names through the Desktop reader", async () => {
	const fields = [
		{ Name: "Plain" },
		{ Name: "Renamed", ExposedName: "Saved Name" },
	];
	const status = { ...Ready, entries: [{ ...Entry, ExposedFields: fields }] };

	expect(await Read(status)).toEqual({ status, managed: ManagedAbsent });
});

it("rejects an exposed field list above the catalog bound", async () => {
	const fields = Array.from(
		{ length: 4097 }, (_item, index) => ({ Name: "F" + index }),
	);
	const status = {
		...Ready, entries: [{ ...Entry, ExposedFields: fields }],
	};

	await expect(Read(status)).rejects.toThrow("invalid");
});

it.each([
	[],
	[{ Name: "1bad" }],
	[{ Name: "Plain" }, { Name: "Plain" }],
	[{ Name: "Plain", ExposedName: "  " }],
	[{ Name: "Plain", ExposedName: "bad\nname" }],
	[{ Name: "Plain", Extra: true }],
	[null],
	"Plain",
])("rejects malformed exposed field metadata %j", async fields => {
	const status = {
		...Ready, entries: [{ ...Entry, ExposedFields: fields }],
	};

	await expect(Read(status)).rejects.toThrow("invalid");
});
