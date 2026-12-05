// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { ReadScriptCatalog } from "../Source/Main/ProjectScriptCatalogStatus";

const Entry = {
	Name: "CNew", File: "/game/Source/New.ts", Path: "Source/New.ts",
	Export: "CNew", Module: "Game", Text: "export class CNew extends CComponent {}",
	DisplayName: "New Component", ScriptAliases: ["NewAlias"],
	bRequiresTransform: false, bOwnsPhysicsBody: true, RenderOwnership: "Mesh Renderer",
};
const Ready = { state: "ready", revision: 2, completed: 2, successful: 2, error: null, entries: [Entry] };
it("preserves typed enum choices through the Desktop catalog reader", async () => {
	const fields = [{ Name: "Mode", Default: 1, Choices: [
		{ Name: "Numeric", Value: 1 }, { Name: "String", Value: "1" },
	] }];
	const status = { ...Ready, entries: [{ ...Entry, EnumFields: fields }] };
	expect(await Read(status)).toEqual({ status, managed: ManagedAbsent });
});

it.each([
	[{ Name: "Mode", Choices: [] }],
	[{ Name: "Mode", Choices: [{ Name: "One", Value: true }] }],
	[{ Name: "Mode", Default: "1", Choices: [{ Name: "One", Value: 1 }] }],
	[{ Name: "Mode", Choices: [{ Name: "One", Value: 1 }, { Name: "One", Value: 2 }] }],
])("rejects malformed compiler enum metadata %j", async (...fields) => {
	await expect(Read({ ...Ready, entries: [{ ...Entry, EnumFields: fields }] })).rejects.toThrow("invalid");
});

it("preserves canonical vector field names through the Desktop catalog reader", async () => {
	const status = { ...Ready, entries: [{ ...Entry, VectorFields: ["Position", "Offset"] }] };
	expect(await Read(status)).toEqual({ status, managed: ManagedAbsent });
	for (const fields of [["Position", "Position"], ["invalid/path"], [42], "Offset"]) {
		await expect(Read({ ...Ready, entries: [{ ...Entry, VectorFields: fields }] })).rejects.toThrow("invalid");
	}
});

it("preserves explicit vector initializer defaults for known axes", async () => {
	const defaults = [
		{ Name: "Offset", Axes: { Z: 0, Y: -2, X: 1 } },
		{ Name: "Planar", Axes: { X: 9, Y: 0 } },
	];
	const entry = {
		...Entry, VectorFields: ["Offset"], Vector2Fields: ["Planar"], VectorDefaults: defaults,
	};
	const status = { ...Ready, entries: [entry] };
	expect(await Read(status)).toEqual({
		status: { ...status, entries: [{ ...entry, VectorDefaults: [
			{ Name: "Offset", Axes: { X: 1, Y: -2, Z: 0 } },
			{ Name: "Planar", Axes: { X: 9, Y: 0 } },
		] }] },
		managed: ManagedAbsent,
	});
});

it.each([
	[{ Name: "Missing", Axes: { X: 1, Y: 2 } }],
	[{ Name: "Planar", Axes: { X: 1, Y: 2 } }, { Name: "Planar", Axes: { X: 0, Y: 0 } }],
	[{ Name: "Planar", Axes: { X: 1, Y: 2, Z: 0 } }],
	[{ Name: "Offset", Axes: { X: 1, Y: 2 } }],
	[{ Name: "Planar", Axes: { X: Number.POSITIVE_INFINITY, Y: 0 } }],
	[{ Name: "Planar", Axes: { X: "1", Y: 0 } }],
	[{ Name: "Planar", Axes: { X: 1, Y: 0 }, Extra: true }],
	[{ Name: "Offset", Axes: { X: 1, Y: 2, Z: 0, W: 1 } }],
])("rejects unsafe vector initializer defaults %j", async (...defaults) => {
	await expect(Read({ ...Ready, entries: [{
		...Entry, VectorFields: ["Offset"], Vector2Fields: ["Planar"], VectorDefaults: defaults,
	}] })).rejects.toThrow("invalid");
});

it("preserves script slider bounds and display hints", async () => {
	const fields = [
		{ Name: "Speed", Slider: { Maximum: 10, Minimum: 0 } },
		{ Name: "Custom", DisplayHint: "Vector3" },
		{ Name: "Renamed", ExposedName: "Saved Name", DisplayHint: "Vector2" },
	];
	const status = { ...Ready, entries: [{ ...Entry, ExposedFields: fields }] };
	expect(await Read(status)).toEqual({
		status: { ...status, entries: [{ ...Entry, ExposedFields: [
			{ Name: "Speed", Slider: { Minimum: 0, Maximum: 10 } },
			{ Name: "Custom", DisplayHint: "Vector3" },
			{ Name: "Renamed", ExposedName: "Saved Name", DisplayHint: "Vector2" },
		] }] },
		managed: ManagedAbsent,
	});
});

it.each([
	[{ Name: "Speed", Slider: { Minimum: 4, Maximum: 1 } }],
	[{ Name: "Speed", Slider: { Minimum: 0, Maximum: Number.POSITIVE_INFINITY } }],
	[{ Name: "Speed", Slider: { Minimum: 0, Maximum: 10, Default: 1 } }],
	[{ Name: "Custom", DisplayHint: "Color" }],
	[{ Name: "Speed", Slider: { Minimum: 0, Maximum: 10 }, Extra: true }],
])("rejects unsafe script presentation metadata %j", async field => {
	await expect(Read({ ...Ready, entries: [{ ...Entry, ExposedFields: [field] }] })).rejects.toThrow("invalid");
});

const ManagedEntry = {
	Name: "BallWatcher",
	FullName: "Game.Scripts.BallWatcher",
	DisplayName: "Ball Watcher",
	ScriptAliases: ["BallWatcher"],
	Members: [{
		Name: "HudKey", DeclaringType: "Game.Scripts.BallWatcher",
		Type: "System.String", Kind: "field", Writable: true,
		Exposed: true, DisplayName: "HUD key",
	}, {
		Name: "InternalState", DeclaringType: "Game.Scripts.BallWatcher",
		Type: "System.Int32", Kind: "field", Writable: true,
		Exposed: false, DisplayName: null,
	}],
	SourceLocations: [{ File: "Source/Scripts/BallWatcher.cs", Line: 19, Column: 2 }],
};
const ManagedCatalog = {
	AssemblyName: "Game",
	ModuleVersionId: "11111111-2222-4333-8444-555555555555",
	Components: [ManagedEntry],
};
const ManagedAbsent = {
	state: "absent", revision: 0, completed: 0, successful: 0,
	error: null, catalog: null,
};
const ManagedReady = {
	state: "ready", revision: 1, completed: 1, successful: 1,
	error: null, catalog: ManagedCatalog,
};

async function WithServer(listener: RequestListener, test: (url: string) => Promise<void>): Promise<void> {
	const server = createServer(listener);
	try {
		await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
		await test("http://127.0.0.1:" + (server.address() as AddressInfo).port + "/");
	} finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}

async function Read(status: unknown, managed: unknown = ManagedAbsent): Promise<unknown> {
	let result: unknown;
	await WithServer((request, response) => {
		expect(request.url).toBe("/__cse/script-catalog");
		expect(request.method).toBe("GET");
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ status, managed }));
	}, async url => { result = await ReadScriptCatalog(url); });
	return result;
}

it.each([
	Ready,
	{ ...Ready, state: "building", revision: 3 },
	{ ...Ready, state: "failed", revision: 3, completed: 3, error: "invalid field" },
	{ state: "building", revision: 1, completed: 0, successful: 0, error: null, entries: [] },
	{ state: "failed", revision: 1, completed: 1, successful: 0, error: "", entries: [] },
	{ ...Ready, entries: [] },
])("returns a validated complete last-good snapshot (%j)", async status => {
	expect(await Read(status)).toEqual({ status, managed: ManagedAbsent });
});

it("copies only recognized metadata properties", async () => {
	const status = { ...Ready, extra: true, entries: [{ ...Entry, Extra: "ignored" }] };
	const managed = { ...ManagedReady, extra: true, catalog: {
		...ManagedCatalog, Extra: "ignored",
		Components: [{ ...ManagedEntry, Extra: "ignored" }],
	} };
	expect(await Read(status, managed)).toEqual({
		status: Ready,
		managed: ManagedReady,
	});
});

it("transports a managed catalog and retains it during a later failed revision", async () => {
	const building = {
		state: "building", revision: 2, completed: 1, successful: 1,
		error: null, catalog: ManagedCatalog,
	};
	const failed = {
		state: "failed", revision: 3, completed: 3, successful: 1,
		error: "compile failed", catalog: ManagedCatalog,
	};
	expect(await Read(Ready, building)).toEqual({
		status: Ready,
		managed: building,
	});
	expect(await Read(Ready, failed)).toEqual({
		status: Ready,
		managed: failed,
	});
});

it.each([
	null, 7, { ...Ready, state: "unknown" }, { ...Ready, revision: 0 }, { ...Ready, revision: 1.5 },
	{ ...Ready, completed: -1 }, { ...Ready, successful: 3 }, { ...Ready, completed: 3 },
	{ ...Ready, revision: 3 }, { ...Ready, successful: 1 }, { ...Ready, error: "unexpected" },
	{ ...Ready, state: "building" }, { ...Ready, state: "building", revision: 3, error: "unexpected" },
	{ ...Ready, state: "failed" }, { ...Ready, state: "failed", revision: 3, completed: 3, error: null },
	{ ...Ready, state: "failed", revision: 3, completed: 3, error: "x".repeat(4097) },
	{ ...Ready, state: "failed", successful: 0, error: "first error" },
	{ ...Ready, entries: null }, { ...Ready, entries: [null] }, { ...Ready, entries: [1] },
	{ ...Ready, entries: [{ ...Entry, Name: "" }] }, { ...Ready, entries: [{ ...Entry, File: 1 }] },
	{ ...Ready, entries: [{ ...Entry, Path: "" }] }, { ...Ready, entries: [{ ...Entry, DisplayName: "" }] },
	{ ...Ready, entries: [{ ...Entry, ScriptAliases: [""] }] },
	{ ...Ready, entries: [{ ...Entry, ScriptAliases: ["Alias", "Alias"] }] },
	{ ...Ready, entries: [{ ...Entry, bRequiresTransform: true }] },
	{ ...Ready, entries: [{ ...Entry, bOwnsPhysicsBody: false }] },
	{ ...Ready, entries: [{ ...Entry, RenderOwnership: "Unknown" }] },
	{ ...Ready, entries: [{ ...Entry, Export: "" }] }, { ...Ready, entries: [{ ...Entry, Module: "" }] },
	{ ...Ready, entries: [{ ...Entry, Text: false }] }, { ...Ready, entries: [Entry, Entry] },
])("rejects malformed or inconsistent JS metadata (%j)", async status => {
	await expect(Read(status)).rejects.toThrow("invalid");
});

it.each([
	null,
	{ ...ManagedReady, state: "unknown" },
	{ ...ManagedReady, revision: 0 },
	{ ...ManagedReady, successful: 0 },
	{ ...ManagedReady, catalog: null },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, ModuleVersionId: "not-a-guid" } },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, Components: [ManagedEntry, ManagedEntry] } },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, Components: [{
		...ManagedEntry, ScriptAliases: ["Same", "Same"],
	}] } },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, Components: [{
		...ManagedEntry, SourceLocations: [{
			File: "Source/../outside.cs", Line: 1, Column: 1,
		}],
	}] } },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, Components: [{
		...ManagedEntry, Members: [{
			Name: "Value", DeclaringType: "Game.Scripts.BallWatcher",
			Type: "System.Int32", Kind: "method", Writable: true,
			Exposed: true, DisplayName: null,
		}],
	}] } },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, Components: [{
		...ManagedEntry, Members: [{
			...ManagedEntry.Members[0], Exposed: "yes",
		}],
	}] } },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, Components: [{
		...ManagedEntry, Members: [{
			...ManagedEntry.Members[0], Exposed: false, DisplayName: "Alias",
		}],
	}] } },
	{ ...ManagedReady, catalog: { ...ManagedCatalog, Components: [{
		...ManagedEntry, Members: [{
			...ManagedEntry.Members[0], DisplayName: "",
		}],
	}] } },
	{ ...ManagedReady, state: "building", revision: 2, completed: 1, successful: 1, error: "unexpected" },
	{ ...ManagedReady, state: "failed", revision: 3, completed: 3, successful: 1, error: null },
	{ ...ManagedReady, state: "absent", revision: 1 },
])("rejects malformed or inconsistent managed metadata (%j)", async managed => {
	await expect(Read(Ready, managed)).rejects.toThrow("invalid");
});

it("rejects oversized metadata instead of publishing a partial catalog", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({
			status: { ...Ready, entries: [{ ...Entry, Text: "x".repeat(17 * 1024 * 1024) }] },
			managed: ManagedAbsent,
		}));
	}, async url => { await expect(ReadScriptCatalog(url)).rejects.toThrow("too large"); });
});

it("does not follow a catalog redirect", async () => {
	let requests = 0;
	await WithServer((_request, response) => {
		requests++;
		response.writeHead(302, { Location: "/elsewhere" }).end();
	}, async url => { await expect(ReadScriptCatalog(url)).rejects.toThrow(); });
	expect(requests).toBe(1);
});

it("preserves enum names through the Desktop catalog reader", async () => {
	const member = { ...ManagedEntry.Members[0], Type: "Game.Mode", EnumNames: ["Idle", "Running"], EnumDefault: "Running" };
	const managed = {
		...ManagedReady,
		catalog: { ...ManagedCatalog, Components: [{ ...ManagedEntry, Members: [member] }] },
	};
	expect(await Read(Ready, managed)).toMatchObject({
		managed: { catalog: { Components: [{ Members: [member] }] } },
	});
	member.EnumDefault = "running";
	await expect(Read(Ready, managed)).rejects.toThrow("invalid");
	member.EnumDefault = "Running";
	member.EnumNames = ["Idle", "Idle"];
	await expect(Read(Ready, managed)).rejects.toThrow("invalid");
});

it("validates and preserves managed collection shapes across the catalog reader", async () => {
	const member = { ...ManagedEntry.Members[0], Type: "System.Collections.Generic.Dictionary`2[System.String,System.Int32]",
		Collection: { Kind: "dictionary", ElementType: "System.Int32" }, CollectionDefault: { level: -7 } };
	const managed = {
		...ManagedReady,
		catalog: { ...ManagedCatalog, Components: [{ ...ManagedEntry, Members: [member] }] },
	};
	expect(await Read(Ready, managed)).toMatchObject({
		managed: { catalog: { Components: [{ Members: [member] }] } },
	});
	member.CollectionDefault.level = 2147483648;
	await expect(Read(Ready, managed)).rejects.toThrow("invalid");
	member.CollectionDefault.level = -7;
	member.Collection.Kind = "list";
	await expect(Read(Ready, managed)).rejects.toThrow("invalid");
});

it("defaults older managed member records to non-exposed", async () => {
	const legacy = { ...ManagedEntry.Members[0] } as Record<string, unknown>;
	delete legacy["Exposed"];
	delete legacy["DisplayName"];
	const managed = {
		...ManagedReady,
		catalog: {
			...ManagedCatalog,
			Components: [{ ...ManagedEntry, Members: [legacy] }],
		},
	};
	expect(await Read(Ready, managed)).toMatchObject({
		managed: {
			catalog: {
				Components: [{
					Members: [{ Exposed: false, DisplayName: null }],
				}],
			},
		},
	});
});

it.each([
	17, "/Source/Probe.cs", "Elsewhere/Probe.cs", "Source/Scripts\\Probe.cs",
	"Source/C:/Probe.cs", "Source//Probe.cs", "Source/./Probe.cs", "Source/Bad\u0001.cs",
])("rejects invalid source hint paths (%j)", async File => {
	const managed = { ...ManagedReady, catalog: {
		...ManagedCatalog, Components: [{
			...ManagedEntry, SourceLocations: [{ File, Line: 1, Column: 1 }],
		}],
	} };
	await expect(Read(Ready, managed)).rejects.toThrow("invalid");
});

it.each([
	null, { ...ManagedEntry, Name: "" }, { ...ManagedEntry, FullName: "" },
	{ ...ManagedEntry, DisplayName: "Bad\u0001label" },
	{ ...ManagedEntry, SourceLocations: null },
	{ ...ManagedEntry, SourceLocations: Array(2049).fill(ManagedEntry.SourceLocations[0]) },
	{ ...ManagedEntry, ScriptAliases: Array(129).fill("Alias") },
	{ ...ManagedEntry, Members: null },
])("rejects invalid managed declaration shapes (%#)", async component => {
	await expect(Read(Ready, { ...ManagedReady, catalog: {
		...ManagedCatalog, Components: [component],
	} })).rejects.toThrow("invalid");
});

it("normalizes optional display names and redundant full-name aliases", async () => {
	const legacy: Partial<typeof ManagedEntry> = { ...ManagedEntry };
	delete legacy.DisplayName;
	const component = {
		...legacy, ScriptAliases: [ManagedEntry.FullName, "BallWatcher"],
	};
	const managed = { ...ManagedReady, catalog: {
		...ManagedCatalog, Components: [component],
	} };
	expect(await Read(Ready, managed)).toEqual({ status: Ready, managed: {
		...ManagedReady, catalog: {
			...ManagedCatalog, Components: [{ ...ManagedEntry, DisplayName: null }],
		},
	} });
});

it("rejects colliding keys across distinct managed components", async () => {
	const second = { ...ManagedEntry, Name: "Other", FullName: "Game.Other" };
	await expect(Read(Ready, { ...ManagedReady, catalog: {
		...ManagedCatalog, Components: [ManagedEntry, second],
	} })).rejects.toThrow("invalid");
});

it.each([null, [], 42])("rejects a non-record catalog envelope (%j)", async envelope => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(envelope));
	}, async url => { await expect(ReadScriptCatalog(url)).rejects.toThrow("invalid"); });
});

it("preserves a declaration without optional presentation metadata", async () => {
	const entry = {
		Name: Entry.Name, File: Entry.File, Export: Entry.Export,
		Module: Entry.Module, Text: Entry.Text,
	};
	const status = { ...Ready, entries: [entry] };
	expect(await Read(status)).toEqual({ status, managed: ManagedAbsent });
});

it("transports validated nested managed member shapes", async () => {
	const ObjectMembers = [{ Name: "Mode", Type: "Game.Mode", EnumNames: ["Idle"] }];
	const member = { ...ManagedEntry.Members[0], Type: "Game.Settings", ObjectMembers };
	const managed = { ...ManagedReady, catalog: {
		...ManagedCatalog, Components: [{ ...ManagedEntry, Members: [member] }],
	} };
	expect(await Read(Ready, managed)).toEqual({ status: Ready, managed });
	ObjectMembers.push(ObjectMembers[0]!);
	await expect(Read(Ready, managed)).rejects.toThrow();
});
