// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, expect, it, vi } from "vitest";
import { FolderIndex } from "../../../Modules/ContentBrowser/Source/Folders";
import { EditorFolderColors } from "../Source/EditorFolderColors";

afterEach(() => vi.unstubAllGlobals());

it.each(["current", "replacement"] as const)("orders folder writes within the %s project lifetime", async (lifetime) => {
	const folders = new FolderIndex();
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
