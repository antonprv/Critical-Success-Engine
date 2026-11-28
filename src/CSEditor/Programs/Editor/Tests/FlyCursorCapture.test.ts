// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, expect, it, vi } from "vitest";
import { CSFlyCursorCapture, FlyCursorCapture } from "../../../Modules/SceneEdit/Source/FlyCursorCapture";

it("uses the canonical constructor", () => {
	expect(CSFlyCursorCapture.name).toBe("CSFlyCursorCapture");
	expect(FlyCursorCapture).toBe(CSFlyCursorCapture);
});

afterEach(() => vi.restoreAllMocks());

function Harness(promise = true) {
	const canvas = document.createElement("canvas");
	let element: Element | null = null;
	let grant!: () => void;
	let reject!: (error: Error) => void;
	const pending = new Promise<void>((resolve, fail) => { grant = () => { element = canvas; document.dispatchEvent(new Event("pointerlockchange")); resolve(); }; reject = fail; });
	Object.defineProperty(document, "pointerLockElement", { configurable: true, get: () => element });
	const exit = vi.fn(() => { element = null; document.dispatchEvent(new Event("pointerlockchange")); });
	Object.defineProperty(document, "exitPointerLock", { configurable: true, value: exit });
	Object.defineProperty(canvas, "requestPointerLock", { value: vi.fn(() => promise ? pending : undefined) });
	const lost = vi.fn(); const cursor = new CSFlyCursorCapture(canvas, lost);
	return { canvas, cursor, lost, grant, reject, exit, escape: () => { element = null; document.dispatchEvent(new Event("pointerlockchange")); } };
}

it("owns the native lock until mouse-up, and reports an external Escape release", async () => {
	const h = Harness(); h.cursor.Begin(); h.grant(); await Promise.resolve();
	expect(h.cursor.Locked).toBe(true);
	h.cursor.End(); expect(h.exit).toHaveBeenCalledTimes(1); expect(h.lost).not.toHaveBeenCalled();
	h.cursor.Dispose();
	const second = Harness(); second.cursor.Begin(); second.grant(); await Promise.resolve();
	second.escape(); expect(second.lost).toHaveBeenCalledTimes(1); expect(second.cursor.Locked).toBe(false);
	second.cursor.Dispose();
});

it.each([true, false])("releases a late lock grant after disposal (promise: %s)", async (promise) => {
	const h = Harness(promise); h.cursor.Begin(); h.cursor.Dispose(); h.grant(); await Promise.resolve();
	expect(h.cursor.Locked).toBe(false); expect(h.exit).toHaveBeenCalledTimes(1); expect(h.lost).not.toHaveBeenCalled();
});

it("handles a rejected request without changing the cursor or releasing someone else's lock", async () => {
	const h = Harness(); h.cursor.Begin(); h.reject(new Error("Denied")); await Promise.resolve();
	h.cursor.End(); h.cursor.Dispose(); expect(h.exit).not.toHaveBeenCalled(); expect(h.lost).not.toHaveBeenCalled();
});
