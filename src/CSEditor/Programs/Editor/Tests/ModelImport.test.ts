// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { ValidateModelImport } from "../../../Modules/ContentBrowser/Source/ModelImport";

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
describe("model import validation", () => {
	it("accepts embedded glTF and rejects missing, external or malformed data", () => {
		expect(ValidateModelImport("model.gltf", encode({ asset: { version: "2.0" }, buffers: [{ uri: "data:application/octet-stream;base64,AA==" }] }))).toBeNull();
		expect(ValidateModelImport("model.gltf", encode({ asset: { version: "2.0" }, images: [{ uri: "texture.png" }] }))).toContain("self-contained");
		expect(ValidateModelImport("model.gltf", encode({ asset: { version: "1.0" } }))).toContain("2.0");
		expect(ValidateModelImport("model.gltf", new Uint8Array([255]))).toContain("invalid");
		expect(ValidateModelImport("../model.gltf", encode({}))).toContain("Choose");
	});
	it("checks GLB header and embedded JSON", () => {
		const json = encode({ asset: { version: "2.0" } });
		const paddedLength = Math.ceil(json.length / 4) * 4;
		const bytes = new Uint8Array(20 + paddedLength);
		const view = new DataView(bytes.buffer);
		view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
		view.setUint32(12, paddedLength, true); view.setUint32(16, 0x4e4f534a, true); bytes.fill(0x20, 20); bytes.set(json, 20);
		expect(ValidateModelImport("model.glb", bytes)).toBeNull();
		view.setUint32(8, bytes.length + 1, true);
		expect(ValidateModelImport("model.glb", bytes)).toContain("invalid");
	});
});
