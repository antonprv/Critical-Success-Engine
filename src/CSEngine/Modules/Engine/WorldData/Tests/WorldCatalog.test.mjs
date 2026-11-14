import assert from "node:assert/strict";
import { test } from "node:test";
import { CreateWorldCatalog, ReadLevelSource, ReadWorldSource } from "../Source/Index.ts";

function Fixture() {
	const east = { id: "east", sceneId: "house", position: [1, 0, 0], rotation: [0, 0, 0, 1] };
	const west = { ...east, id: "west", position: [-1, 0, 0] };
	const worlds = [ReadWorldSource(JSON.stringify({
		version: 1, id: "valley", instances: [east, west], levelIds: ["interior"],
	}))];
	const levels = [ReadLevelSource(JSON.stringify({ version: 1, id: "interior", instances: [] }))];
	return { worlds, levels, scenes: [{ id: "house", localEntityIds: ["door"] }] };
}

test("indexes dormant entities across two instances of one scene", () => {
	const input = Fixture();
	const catalog = CreateWorldCatalog(input);
	const address = { locationId: "valley", instanceId: "east", localEntityId: "door" };
	assert.equal(catalog.version, 1);
	assert.deepEqual(catalog.findEntity(address)?.position, [1, 0, 0]);
	assert.deepEqual(catalog.findEntity({ ...address, instanceId: "west" })?.position, [-1, 0, 0]);
	assert.equal(catalog.findEntity({ ...address, localEntityId: "missing" }), undefined);
	assert.equal(catalog.findEntity({ ...address, instanceId: "missing" }), undefined);
	assert.equal(catalog.findPlacement("missing", "east"), undefined);
	assert.equal(catalog.levelsOf("interior"), undefined);
	assert.deepEqual(catalog.levelsOf("valley"), ["interior"]);
	input.worlds[0].instances.reverse();
	assert.deepEqual(CreateWorldCatalog(input).findEntity(address), catalog.findEntity(address));
});

test("owns an immutable snapshot independently of caller changes", () => {
	const input = Fixture();
	const catalog = CreateWorldCatalog(input);
	const placement = catalog.findPlacement("valley", "east");
	assert.throws(() => { placement.position[0] = 100; }, TypeError);
	assert.throws(() => { placement.rotation[3] = 0; }, TypeError);
	assert.throws(() => { placement.sceneId = "other"; }, TypeError);
	assert.throws(() => catalog.levelsOf("valley").push("other"), TypeError);
	input.worlds[0].instances[0].position[0] = 21;
	input.worlds[0].levelIds.length = 0;
	input.scenes[0].localEntityIds.length = 0;
	assert.equal(catalog.findEntity({ locationId: "valley", instanceId: "east", localEntityId: "door" }), placement);
	assert.equal(placement.position[0], 1);
	assert.deepEqual(catalog.levelsOf("valley"), ["interior"]);
});

test("reports missing and ambiguous references by stable ID", () => {
	for (const [mutate, expected] of [
		[(input) => { input.scenes.length = 0; }, /Location "valley" instance "east": unknown scene "house"/],
		[(input) => { input.levels.length = 0; }, /World "valley": unknown level "interior"/],
		[(input) => input.worlds[0].levelIds.push("interior"), /level index: duplicate ID/],
		[(input) => { input.levels[0].id = "valley"; }, /Location index: duplicate ID "valley"/],
		[(input) => input.worlds[0].instances.push(input.worlds[0].instances[0]), /duplicate ID "east"/],
		[(input) => input.scenes[0].localEntityIds.push("door"), /entity index: duplicate ID "door"/],
		[(input) => input.scenes.push(input.scenes[0]), /Scene index: duplicate ID "house"/],
		[(input) => input.scenes[0].localEntityIds.push(" "), /expected a nonempty ID/],
	]) {
		const input = Fixture();
		mutate(input);
		assert.throws(() => CreateWorldCatalog(input), expected);
	}
});
