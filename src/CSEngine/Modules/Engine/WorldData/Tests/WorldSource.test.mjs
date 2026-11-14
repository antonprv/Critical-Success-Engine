import assert from "node:assert/strict";
import { test } from "node:test";
import { ReadLevelSource, ReadWorldSource } from "../Source/Index.ts";

const placement = {
	id: "east-house",
	sceneId: "house",
	position: [1, 2, 3],
	rotation: [0, 0, 0, 1],
};
const level = { version: 1, id: "interior", instances: [placement] };
const second = { ...placement, id: "west-house", position: [-1, 2, 3] };
const world = { ...level, id: "valley", instances: [placement, second], levelIds: ["interior"] };

test("reads versioned locations and preserves independent instance IDs", () => {
	assert.deepEqual(ReadLevelSource(JSON.stringify(level)), level);
	assert.deepEqual(ReadWorldSource(JSON.stringify(world)), world);
	const reversed = ReadWorldSource(JSON.stringify({ ...world, instances: [second, placement] }));
	assert.deepEqual(reversed.instances.find(({ id }) => id === placement.id), placement);
});

test("reports malformed JSON and incompatible version with the source path", () => {
	assert.throws(() => ReadLevelSource("{", "House.cselevel"), /House\.cselevel: invalid JSON/);
	assert.throws(() => ReadLevelSource("[]"), /expected an object/);
	assert.throws(() => ReadLevelSource('{"version":2}'), /version: expected version 1/);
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
