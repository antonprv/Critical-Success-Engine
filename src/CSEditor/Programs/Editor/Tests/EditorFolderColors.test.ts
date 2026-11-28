// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, expect, it, vi } from "vitest";
import { CSContentFolderIndex } from "../../../Modules/ContentBrowser/Source/Folders";
import { EditorFolderColors } from "../Source/EditorFolderColors";

afterEach(() => vi.unstubAllGlobals());

it("uses the canonical folder color constructor", async () => {
	const api = await import("../Source/EditorFolderColors");
	expect(api.EditorFolderColors).toBe(api.CSEditorFolderColors);
	expect(api.CSEditorFolderColors.name).toBe("CSEditorFolderColors");
});

it.each(["current", "replacement"] as const)("orders folder writes within the %s project lifetime", async (lifetime) => {
	const folders = new CSContentFolderIndex();
	const status = vi.fn();
	const refresh = vi.fn();
	const colors = new EditorFolderColors(folders, status, refresh);
	const first = "Content/First/";
	const second = "Content/Second/";
	const nextFolder = { Id: "folder-1", Path: second, Color: "Blue" };
	let finishFirst!: (response: Response) => void;
	const firstResponse = new Promise<Response>((resolve) => { finishFirst = resolve; });
	const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
		.mockImplementationOnce(() => firstResponse)
		.mockImplementation(async () => Response.json({ Path: ".editor/folders.json" }));
	vi.stubGlobal("fetch", fetch);

	const active = colors.ColorFolder(JSON.stringify({ Path: first, Color: "Red" }));
	const queued = colors.ColorFolder(JSON.stringify({ Path: second, Color: "Gold" }));
	try {
		await Promise.resolve();
		const writesBeforeSettlement = fetch.mock.calls.length;
		if (lifetime === "replacement") {
			colors.ResetProject();
			await colors.ColorFolder(JSON.stringify({ Path: second, Color: "Blue" }));
		}

		finishFirst(Response.json({ Error: "First write failed." }, { status: 500 }));
		await Promise.all([active, queued]);

		const expected = lifetime === "replacement" ? nextFolder : { ...nextFolder, Color: "Gold" };
		expect({
			writesBeforeSettlement,
			requests: fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body))),
			folders: folders.Rows(),
		}).toEqual({
			writesBeforeSettlement: 1,
			requests: [
				{ Next: 2, Folders: [{ Id: "folder-1", Path: first, Color: "Red" }] },
				{ Next: 2, Folders: [expected] },
			],
			folders: [expected],
		});
		expect(status.mock.calls).toEqual(lifetime === "replacement" ? [[second]] : [["First write failed."], [second]]);
		expect(refresh).toHaveBeenCalledTimes(lifetime === "replacement" ? 1 : 2);
	} finally {
		finishFirst(new Response(null, { status: 500 }));
		await Promise.allSettled([active, queued]);
	}
});

it.each(["read", "write"] as const)("orders folder reads and writes when the %s starts first", async (first) => {
	const folders = new CSContentFolderIndex();
	const colors = new EditorFolderColors(folders, vi.fn(), vi.fn());
	const oldFolder = { Id: "folder-4", Path: "Content/Old/", Color: "Gold" };
	const added = { Id: "folder-5", Path: "Content/New/", Color: "Blue" };
	let stored = { Next: 5, Folders: [oldFolder] };
	let release!: () => void;
	const barrier = new Promise<void>((resolve) => { release = resolve; });
	const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
		const write = init?.method === "POST";
		if (first === (write ? "write" : "read")) await barrier;
		if (!write) return Response.json(stored);
		stored = JSON.parse(String(init?.body)) as typeof stored;
		return Response.json({ Path: ".editor/folders.json" });
	});
	vi.stubGlobal("fetch", fetch);

	if (first === "write") folders.Load(stored);
	const read = () => colors.LoadFolders();
	const write = () => colors.ColorFolder(JSON.stringify({ Path: added.Path, Color: added.Color }));
	const pending = first === "read" ? [read(), write()] : [write(), read()];
	try {
		await Promise.resolve();
		const requestsBeforeSettlement = fetch.mock.calls.length;
		release();
		await Promise.all(pending);
		expect({
			requestsBeforeSettlement,
			requests: fetch.mock.calls.map(([, init]) => init?.method ?? "GET"),
			persisted: stored,
			visible: folders.Rows(),
		}).toEqual({
			requestsBeforeSettlement: 1,
			requests: first === "read" ? ["GET", "POST"] : ["POST", "GET"],
			persisted: { Next: 6, Folders: [oldFolder, added] },
			visible: [oldFolder, added],
		});
	} finally {
		release();
		await Promise.allSettled(pending);
	}
});
