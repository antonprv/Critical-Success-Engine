// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ImportModelBundle } from "../../../Modules/ContentBrowser/Source/ModelBundle";

const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
it("imports a model and its resources or leaves no partial asset folder", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-model-bundle-"));
	try {
		mkdirSync(join(root, "Content"));
		const model = text({ asset: { version: "2.0" }, buffers: [{ uri: "mesh.bin" }], images: [{ uri: "textures/diffuse.png" }] });
		const files = [{ Path: "shape.gltf", Bytes: model }, { Path: "mesh.bin", Bytes: new Uint8Array([0, 255]) }, { Path: "textures/diffuse.png", Bytes: new Uint8Array([1, 2, 3]) }];
		expect(ImportModelBundle(root, "Content/", "shape.gltf", files.slice(0, 2))).toMatchObject({ Code: "denied" });
		expect(ImportModelBundle(root, "Content/", "shape.gltf", [...files, { Path: "MESH.BIN", Bytes: new Uint8Array([3]) }])).toMatchObject({ Code: "denied" });
		expect(existsSync(join(root, "Content", "shape"))).toBe(false);
		expect(ImportModelBundle(root, "Content/", "shape.gltf", files)).toEqual({ Path: "Content/shape/shape.gltf" });
		expect(readFileSync(join(root, "Content", "shape", "mesh.bin"))).toEqual(Buffer.from([0, 255]));
		expect(readFileSync(join(root, "Content", "shape", "shape.gltf"))).toEqual(Buffer.from(model));
		expect(readFileSync(join(root, "Content", "shape", "textures", "diffuse.png"))).toEqual(Buffer.from([1, 2, 3]));
		expect(ImportModelBundle(root, "Content/", "shape.gltf", files)).toMatchObject({ Code: "conflict" });
		const bad = text({ asset: { version: "2.0" }, buffers: [{ uri: "nested" }, { uri: "nested/file.bin" }] });
		const badFiles = [{ Path: "bad.gltf", Bytes: bad }, { Path: "nested", Bytes: new Uint8Array([1]) }, { Path: "nested/file.bin", Bytes: new Uint8Array([2]) }];
		expect(ImportModelBundle(root, "Content/", "bad.gltf", badFiles)).toHaveProperty("Error");
		expect(existsSync(join(root, "Content", "bad"))).toBe(false);
		expect(readFileSync(join(root, "Content", "shape", "mesh.bin"))).toEqual(Buffer.from([0, 255]));
	} finally { rmSync(root, { recursive: true, force: true }); }
});
