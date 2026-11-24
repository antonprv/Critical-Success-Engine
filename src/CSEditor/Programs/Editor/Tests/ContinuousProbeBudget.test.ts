import { expect, it } from "vitest";
import { CheckContinuousGeometryBudget, CheckContinuousProbeBudget } from "../Source/ContinuousProbeBudget.ts";
import { ReadProbeBakeSettings } from "../Source/ReadProbeBakeSettings.ts";

it("admits every default preset and rejects oversized background regions", () => {
	const settings = {
		version: 1, map: "Content/hall.cselevelbin", band: 2,
		origin: [0, 0, 0], extent: [1, 1, 1], near: 0.05, far: 8, signedRange: 8,
	};
	for (const quality of ["Preview", "Test", "Production"]) {
		expect(() => CheckContinuousProbeBudget(ReadProbeBakeSettings(JSON.stringify({ ...settings, quality }))))
			.not.toThrow();
	}
	for (const [size, edge] of [
		[[65, 1, 1], 1], [[1, 1, 1], 65], [[4, 4, 4], 33],
	] as const) {
		expect(() => CheckContinuousProbeBudget({ grid: { size: [...size], band: 2, origin: [0, 0, 0], spacing: [1, 1, 1] },
			capture: { size: edge, near: 0.05, far: 8 } })).toThrow(/background lighting budget/);
	}
});

it("accounts for geometry across the whole grid and both passes per face", () => {
	expect(() => CheckContinuousGeometryBudget(4096, [4, 4, 4])).not.toThrow();
	expect(() => CheckContinuousGeometryBudget(4097, [4, 4, 4])).toThrow(/geometry budget/);
	expect(() => CheckContinuousGeometryBudget(4097, [2, 2, 2])).not.toThrow();
});
