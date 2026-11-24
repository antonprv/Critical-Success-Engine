import assert from "node:assert/strict";
import { test } from "node:test";
import { CreateWorldCatalog, ReadLevelSource, ReadWorldSource } from "../Source/Index.ts";

const placement = {
	id: "east-house",
	sceneId: "house",
	position: [1, 2, 3],
	rotation: [0, 0, 0, 1],
};
const level = { version: 1, id: "interior", instances: [placement] };
const second = { ...placement, id: "west-house", position: [-1, 2, 3] };
const world = { ...level, id: "valley", instances: [placement, second], levelIds: ["interior"] };

test("reads optional authored anchors and diagnoses invalid zones", () => {
	const anchor = { id: "exit", position: [2, 3, 4], radius: 0.5 };
	const read = anchors => ReadLevelSource(JSON.stringify({ ...level, anchors }));
	assert.deepEqual(read([anchor]).anchors, [anchor]);
	assert.throws(() => read([anchor, anchor]), /anchors: duplicate ID "exit"/);
	assert.throws(() => read([{ ...anchor, radius: 0 }]), /anchors\[0\]\.radius/);
	assert.throws(() => read([{ ...anchor, position: [2, 3] }]), /anchors\[0\]\.position/);
});

test("reads versioned locations and preserves independent instance IDs", () => {
	assert.deepEqual(ReadLevelSource(JSON.stringify(level)), level);
	assert.deepEqual(ReadWorldSource(JSON.stringify(world)), world);
	const reversed = ReadWorldSource(JSON.stringify({ ...world, instances: [second, placement] }));
	assert.deepEqual(reversed.instances.find(({ id }) => id === placement.id), placement);
});

test("reports malformed JSON and incompatible version with the source path", () => {
	assert.throws(() => ReadLevelSource("{", "House.cselevel"), /House\.cselevel: invalid JSON/);
	assert.throws(() => ReadLevelSource("[]"), /expected an object/);
	assert.throws(() => ReadLevelSource('{"version":3}'), /version: expected version 1 or 2/);
});

test("loads mixed source versions and converts Blender placements only at the runtime catalog boundary", () => {
	const quarterTurn = Math.SQRT1_2;
	const blenderPlacement = { ...placement, rotation: [0, 0, quarterTurn, quarterTurn] };
	const blender = ReadWorldSource(JSON.stringify({ ...world, version: 2, instances: [blenderPlacement] }));
	const legacy = ReadLevelSource(JSON.stringify(level));
	assert.deepEqual(blender.instances[0], blenderPlacement);
	const catalog = CreateWorldCatalog({
		worlds: [blender],
		levels: [legacy],
		scenes: [{ id: "house", localEntityIds: ["door"] }],
	});
	assert.deepEqual(catalog.findPlacement(legacy.id, placement.id), placement);
	assert.deepEqual(catalog.findEntity({
		locationId: blender.id,
		instanceId: placement.id,
		localEntityId: "door",
	}), {
		...placement, position: [1, 3, -2], rotation: [0, quarterTurn, 0, quarterTurn],
	});
	assert.deepEqual(blender.instances[0], blenderPlacement);
});

test("publishes native placements for both file versions without modifying the sources", () => {
	const input = { coordinateVersion: 2, worlds: [{ ...world, version: 2 }], levels: [level],
		scenes: [{ id: placement.sceneId, localEntityIds: ["door"] }] };
	const catalog = CreateWorldCatalog(input);
	assert.deepEqual(catalog.findPlacement(world.id, placement.id), placement);
	assert.deepEqual(catalog.findPlacement(level.id, placement.id).position, [1, -3, 2]);
	assert.deepEqual(level.instances[0].position, [1, 2, 3]);
	assert.throws(() => CreateWorldCatalog({ ...input, coordinateVersion: 3 }), /coordinate version/);
});

test("rejects ambiguous identifiers and unsupported transforms", () => {
	for (const [instance, message] of [
		[{ ...placement, id: " " }, /instances\[0\]\.id/],
		[{ ...placement, scale: [1, 1, 1] }, /instances\[0\]\.scale/],
		[{ ...placement, position: [Infinity, 0, 0] }, /finite numbers/],
		[{ ...placement, rotation: [0, 0, 0, 0] }, /unit quaternion/],
	]) {
		assert.throws(() => ReadLevelSource(JSON.stringify({ ...level, instances: [instance] })), message);
	}
	assert.throws(() => ReadLevelSource(JSON.stringify({ ...level, instances: [placement, placement] })), /duplicate ID/);
	assert.throws(() => ReadLevelSource(JSON.stringify({ ...level, instances: {} })), /expected an array/);
	assert.throws(() => ReadLevelSource(JSON.stringify({ ...level, environment: {} })), /unsupported source field/);
	assert.throws(() => ReadWorldSource(JSON.stringify({ ...world, levelIds: ["interior", "interior"] })), /duplicate ID/);
});
