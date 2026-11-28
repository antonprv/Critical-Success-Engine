// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { EditorLivePoseRequests, type PreviewPoseRequest } from "../Source/EditorLivePoseRequests";

it("uses the canonical live pose request constructor", async () => {
	const api = await import("../Source/EditorLivePoseRequests");
	expect(api.EditorLivePoseRequests).toBe(api.CSEditorLivePoseRequests);
	expect(api.CSEditorLivePoseRequests.name).toBe("CSEditorLivePoseRequests");
});

it("deduplicates polling, cancels timers, and ignores old replies", () => {
	vi.useFakeTimers();
	try {
		let open = false;
		const requests = new EditorLivePoseRequests(() => open);
		const send = vi.fn<(request: PreviewPoseRequest) => void>();
		requests.Request(true, send);
		expect(send).not.toHaveBeenCalled();
		expect(requests.Accept(1)).toBe(false);
		open = true;
		requests.Request(false, send);
		requests.Request(true, send);
		expect(send).not.toHaveBeenCalled();
		open = false;
		vi.advanceTimersByTime(50);
		expect(send).not.toHaveBeenCalled();
		open = true;
		requests.Request(false, send);
		requests.Reset();
		vi.advanceTimersByTime(50);
		expect(send).not.toHaveBeenCalled();
		requests.Request(true, send);
		requests.Request(true, send);
		expect(send).toHaveBeenCalledTimes(1);
		const old = send.mock.calls[0]![0];
		requests.Reset();
		requests.Request(false, send);
		vi.advanceTimersByTime(50);
		const current = send.mock.calls[1]![0];
		expect(requests.Accept(old.id)).toBe(false);
		expect(requests.Accept(current.id)).toBe(true);
		expect(requests.Accept(current.id)).toBe(false);
	} finally {
		vi.useRealTimers();
	}
});
