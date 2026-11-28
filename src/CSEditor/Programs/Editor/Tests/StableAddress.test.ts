// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { RenameAddressed, ReorderAddressed, SameAddress, type FAddressedEntity } from "../../../Modules/SceneEdit/Source/StableAddress";

const Lamp: FAddressedEntity = {
	Address: { LocationId: "Town", InstanceId: "A", LocalId: "lamp" },
	Name: "Lamp",
};
const Camera: FAddressedEntity = {
	Address: { LocationId: "Town", InstanceId: "A", LocalId: "camera" },
	Name: "Camera",
};

describe("stable entity address", () => {
	it("keeps the address when the name or the order changes", () => {
		expect(SameAddress(Lamp.Address, { ...Lamp.Address })).toBe(true);
		expect(SameAddress(Lamp.Address, Camera.Address)).toBe(false);
		const renamed = RenameAddressed([Lamp, Camera], "lamp", "Torch");
		expect(renamed[0]?.Name).toBe("Torch");
		expect(renamed[0]?.Address).toEqual(Lamp.Address);
		expect(renamed[0]?.Address).not.toBe(Lamp.Address);
		const moved = ReorderAddressed(renamed, "lamp", 1);
		expect(moved.map((entity) => entity.Name)).toEqual(["Camera", "Torch"]);
		expect(moved[1]?.Address).toEqual(Lamp.Address);
		expect(ReorderAddressed(moved, "missing", 0)).toEqual(moved.map((entity) => ({
			Address: { ...entity.Address },
			Name: entity.Name,
		})));
		expect(ReorderAddressed(moved, "camera", 0).map((entity) => entity.Address.LocalId)).toEqual(["camera", "lamp"]);
		expect(ReorderAddressed(moved, "lamp", 1)[1]?.Address.LocalId).toBe("lamp");
	});
});
