import assert from "node:assert/strict";
import { test } from "node:test";
import { CreateWorldCatalog } from "../../WorldData/Source/Index.ts";
import * as runtimeModule from "../Source/Index.ts";

const { WorldRuntime, CSWorldRuntime } = runtimeModule;

const east = { locationId: "town", instanceId: "east" };
const west = { locationId: "town", instanceId: "west" };
const door = { ...east, localEntityId: "door" };
const catalog = CreateWorldCatalog({
	worlds: [],
	levels: [{
		version: 1, id: "town",
		instances: [east, west].map(({ instanceId }, index) => ({
			id: instanceId, sceneId: "house", position: [index, 0, 0], rotation: [0, 0, 0, 1],
		})),
	}],
	scenes: [{ id: "house", localEntityIds: ["door"] }],
});

test("supports canonical world operations alongside legacy callers", async () => {
	assert.equal(CSWorldRuntime, WorldRuntime);
	assert.equal(CSWorldRuntime.name, "CSWorldRuntime");
	let releases = 0;
	const runtime = new CSWorldRuntime(catalog, () => ({
		value: "ready",
		release() { releases++; },
	}));
	assert.deepEqual(runtime.FindEntity(door), runtime.findEntity(door));
	assert.equal(await runtime.Load(east), "ready");
	assert.equal(runtime.GetActive(east), runtime.getActive(east));
	await runtime.Unload(east);
	assert.equal(releases, 1);
	assert.equal(runtime.GetActive(east), undefined);
	assert.equal(await runtime.load(east), "ready");
	await runtime.unload(east);
	assert.equal(releases, 2);
});

test("exposes canonical catalog lookups with identical legacy results", () => {
	assert.equal(catalog.FindPlacement("town", "east"), catalog.findPlacement("town", "east"));
	assert.equal(catalog.FindEntity(door), catalog.findEntity(door));
	assert.equal(catalog.FindEntity({ ...door, localEntityId: "missing" }), undefined);
	assert.equal(catalog.LevelsOf("missing"), catalog.levelsOf("missing"));
});

test("loads separate instances and keeps logical addresses available while dormant", async () => {
	const released = [];
	const runtime = new CSWorldRuntime(catalog, (context) => ({
		value: { generation: context.generation, position: context.placement.position },
		release() { released.push(context.instanceId); },
	}));
	assert.equal(runtime.FindEntity(door)?.id, "east");
	assert.equal(runtime.GetActive(east), undefined);
	const [first, duplicate, second] = await Promise.all([
		runtime.Load(east), runtime.Load(east), runtime.Load(west),
	]);
	assert.equal(first, duplicate);
	assert.notEqual(first, second);
	await Promise.all([runtime.Unload(east), runtime.Unload(east)]);
	assert.deepEqual(released, ["east"]);
	assert.equal(runtime.GetActive(west), second);
	assert.equal(runtime.GetActive(east), undefined);
	assert.equal(runtime.FindEntity(door)?.id, "east");
	assert.notEqual((await runtime.Load(east)).generation, first.generation);
	await assert.rejects(runtime.Load({ ...east, instanceId: "missing" }), /Unknown world instance/);
	await runtime.Unload({ ...east, instanceId: "missing" });
});

test("releases late activation before reload and never exposes the cancelled generation", async () => {
	const pending = Promise.withResolvers();
	const started = Promise.withResolvers();
	const releases = [];
	const runtime = new CSWorldRuntime(catalog, (context) => {
		if (context.generation === 1) {
			started.resolve(context);
			return pending.promise;
		}
		return { value: context.generation, release() {} };
	});
	const first = runtime.Load(east);
	const rejected = assert.rejects(first, { name: "AbortError" });
	const context = await started.promise;
	const retiring = runtime.Unload(east);
	const reloaded = runtime.Load(east);
	assert.equal(context.signal.aborted, true);
	assert.equal(runtime.GetActive(east), undefined);
	pending.resolve({ value: 1, release() { releases.push(1); } });
	await rejected;
	await retiring;
	assert.equal(await reloaded, 2);
	assert.deepEqual(releases, [1]);
	assert.equal(runtime.GetActive(east), 2);
});

test("retries activation failures and retains failed retirements until release succeeds", async () => {
	let attempts = 0;
	let releases = 0;
	const runtime = new CSWorldRuntime(catalog, () => {
		if (++attempts === 1) throw new Error("activation failed");
		return {
			value: attempts,
			release() {
				if (++releases === 1) throw new Error("release failed");
			},
		};
	});
	await assert.rejects(runtime.Load(east), /activation failed/);
	assert.equal(await runtime.Load(east), 2);
	await assert.rejects(runtime.Unload(east), /release failed/);
	assert.equal(runtime.GetActive(east), undefined);
	assert.equal(await runtime.Load(east), 3);
	assert.equal(releases, 2);
});

test("waits for preparation and releases entities before resources", async () => {
	const pending = Promise.withResolvers();
	const events = [];
	const runtime = new CSWorldRuntime(catalog, () => ({
		value: "active",
		release() { events.push("entities"); },
	}), () => pending.promise);
	const loading = runtime.Load(east);
	assert.equal(runtime.GetActive(east), undefined);
	pending.resolve({ release() { events.push("resources"); } });
	assert.equal(await loading, "active");
	await runtime.Unload(east);
	assert.deepEqual(events, ["entities", "resources"]);
});

test("cancellation releases late resources without calling activation", async () => {
	const pending = Promise.withResolvers();
	let released = 0;
	const runtime = new CSWorldRuntime(catalog, () => assert.fail("activation after cancellation"),
		() => pending.promise);
	const rejected = assert.rejects(runtime.Load(east), { name: "AbortError" });
	await Promise.resolve();
	const unloading = runtime.Unload(east);
	pending.resolve({ release() { released++; } });
	await Promise.all([rejected, unloading]);
	assert.equal(released, 1);
});

test("retains resources when activation and cleanup fail, then retries release", async () => {
	let releases = 0;
	const runtime = new CSWorldRuntime(catalog, () => { throw new Error("activation"); }, () => ({
		release() { if (++releases === 1) throw new Error("cleanup"); },
	}));
	await assert.rejects(runtime.Load(east), (error) =>
		error instanceof AggregateError && error.errors.map(({ message }) => message).join() === "activation,cleanup");
	await runtime.Unload(east);
	assert.equal(releases, 2);
});

test("prepares providers in order and rolls back completed providers on failure", async () => {
	const events = [];
	const runtime = new CSWorldRuntime(catalog, () => assert.fail("activated after failure"), [
		() => {
			events.push("prepare geometry");
			return { release() { events.push("release geometry"); } };
		},
		() => {
			events.push("prepare collision");
			throw new Error("collision unavailable");
		},
		() => assert.fail("ran after failure"),
	]);
	await assert.rejects(runtime.Load(east), /collision unavailable/);
	assert.deepEqual(events, ["prepare geometry", "prepare collision", "release geometry"]);
});

test("releases providers in reverse and retries without repeating completed cleanup", async () => {
	const events = [];
	let attempts = 0;
	const runtime = new CSWorldRuntime(catalog, () => ({
		value: "active",
		release() { events.push("entities"); },
	}), [
		() => ({ release() { events.push("geometry"); } }),
		() => ({ release() {
			events.push("collision");
			if (++attempts === 1) throw new Error("busy");
		} }),
		() => ({ release() { events.push("navigation"); } }),
	]);
	await runtime.Load(east);
	await assert.rejects(runtime.Unload(east), /busy/);
	assert.deepEqual(events, ["entities", "navigation", "collision"]);
	await runtime.Unload(east);
	assert.deepEqual(events, ["entities", "navigation", "collision", "collision", "geometry"]);
});

test("cancellation between providers skips the remainder and releases the pending result", async () => {
	const pending = Promise.withResolvers();
	const events = [];
	const runtime = new CSWorldRuntime(catalog, () => assert.fail("activated after cancellation"), [
		() => ({ release() { events.push("first"); } }),
		() => pending.promise,
		() => assert.fail("started provider after cancellation"),
	]);
	const rejected = assert.rejects(runtime.Load(east), { name: "AbortError" });
	await Promise.resolve();
	await Promise.resolve();
	const unloading = runtime.Unload(east);
	pending.resolve({ release() { events.push("second"); } });
	await Promise.all([rejected, unloading]);
	assert.deepEqual(events, ["second", "first"]);
});
