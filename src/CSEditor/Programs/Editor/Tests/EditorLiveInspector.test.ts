// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { CSEditorLiveInspector } from "../Source/EditorLiveInspector";

it("rotates through selected fields and discards replies after selection changes or Stop", async () => {
	vi.useFakeTimers();
	const send = vi.fn();
	const show = vi.fn();
	const live = new CSEditorLiveInspector(send, show);
	const player = { sceneId: "moon", sourceIndex: 0, localEntityId: "player", componentName: "Player", field: "Health" };
	const speed = { ...player, field: "Speed" };
	const other = { ...player, sourceIndex: 1, localEntityId: "other" };
	try {
		live.Select([player, speed]);
		expect(send).not.toHaveBeenCalled();
		live.Start();
		expect(send).toHaveBeenLastCalledWith({ id: expect.any(Number), request: player });
		const first = send.mock.lastCall![0];
		expect(first.request).toEqual(player);
		live.Receive({ id: first.id, snapshot: { value: 0 } });
		expect(show).toHaveBeenLastCalledWith([{ request: player, value: 0 }]);
		await vi.advanceTimersByTimeAsync(50);
		const second = send.mock.lastCall![0];
		expect(second.request).toEqual(speed);
		live.Select([other]);
		live.Receive({ id: second.id, snapshot: { value: 42 } });
		await vi.advanceTimersByTimeAsync(50);
		const third = send.mock.lastCall![0];
		expect(third.request).toEqual(other);
		expect(show).toHaveBeenLastCalledWith([]);
		live.Receive({ id: third.id, snapshot: { value: null } });
		expect(show).toHaveBeenLastCalledWith([{ request: other, value: null }]);
		live.Stop();
		live.Start();
		const fourth = send.mock.lastCall![0];
		expect(fourth.id).not.toBe(third.id);
		live.Receive({ id: third.id, snapshot: { value: 42 } });
		expect(show).toHaveBeenLastCalledWith([]);
	} finally {
		live.Stop();
		vi.useRealTimers();
	}
});
