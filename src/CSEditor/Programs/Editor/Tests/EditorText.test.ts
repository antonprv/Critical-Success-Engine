/** @vitest-environment node */
import { expect, it, onTestFinished, vi } from "vitest";
import { ReadEditorText } from "../Source/EditorText";

it("encodes project paths, forwards cancellation and skips error response content", async () => {
	const { signal } = new AbortController();
	const unavailable = new Response("Unavailable", { status: 404 });
	const readErrorBody = vi.spyOn(unavailable, "text");
	const request = vi.fn()
		.mockResolvedValueOnce(new Response("Scene content"))
		.mockResolvedValueOnce(unavailable);
	vi.stubGlobal("fetch", request);
	onTestFinished(() => { vi.unstubAllGlobals(); });

	await expect(ReadEditorText("Content/Room #1.cselevel", signal)).resolves.toBe("Scene content");
	expect(request).toHaveBeenNthCalledWith(1, "/cse-text?path=Content%2FRoom%20%231.cselevel", { signal });
	await expect(ReadEditorText("Content/Missing.cselevel")).resolves.toBeUndefined();
	expect(request).toHaveBeenNthCalledWith(2, "/cse-text?path=Content%2FMissing.cselevel", undefined);
	expect(readErrorBody).not.toHaveBeenCalled();
});
