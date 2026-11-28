// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { CSViewportModelLoads, ViewportModelLoads } from "../../../Modules/SceneEdit/Source/ViewportModelLoads";

it("uses the canonical constructor", () => {
	expect(CSViewportModelLoads.name).toBe("CSViewportModelLoads");
	expect(ViewportModelLoads).toBe(CSViewportModelLoads);
});

it("uses the latest pose and discards replaced, removed and late models", async () => {
	const pending: { url: string; resolve: (model: string) => void; reject: (error: Error) => void; }[] = [];
	const show = vi.fn(), remove = vi.fn(), release = vi.fn(), failed = vi.fn();
	const loads = new CSViewportModelLoads<string, number>((url) => new Promise((resolve, reject) => pending.push({ url, resolve, reject })), show, remove, release, failed);
	loads.Update(1, "old", 1); loads.Update(1, "new", 2); loads.Update(1, "new", 3);
	pending[0]!.resolve("old-model"); pending[1]!.resolve("new-model"); await Promise.resolve();
	expect(show).toHaveBeenCalledExactlyOnceWith(1, "new-model", 3);
	expect(release).toHaveBeenCalledWith("old-model");
	loads.Update(1, "third", 4);
	expect(remove).toHaveBeenCalledWith(1); expect(release).toHaveBeenCalledWith("new-model");
	loads.Remove(1); pending[2]!.resolve("removed-model"); await Promise.resolve();
	expect(release).toHaveBeenCalledWith("removed-model");
	loads.Update(2, "error", 0); pending[3]!.reject(new Error("bad")); await Promise.resolve();
	expect(failed).toHaveBeenCalledOnce();
	loads.Update(2, "late", 0); loads.Dispose(); pending[4]!.resolve("late-model"); await Promise.resolve();
	expect(release).toHaveBeenCalledWith("late-model");
	loads.Update(3, "ignored", 0); expect(pending).toHaveLength(5);
});
