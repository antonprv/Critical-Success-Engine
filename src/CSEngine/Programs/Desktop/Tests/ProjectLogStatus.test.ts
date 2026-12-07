// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { ReadProjectLogs } from "../Source/Main/ProjectLogStatus";
import { ProjectLogFeedBytes } from "../../../Core/Source/Logging/ProjectLogMetadata";

const Record = {
	Sequence: 1, Time: "2026-12-05T00:00:00.000Z", Severity: "Info",
	Category: "Server", Message: "Project server ready", Project: "C:/Games/Moon/Moon.cseproject",
};

async function WithServer(listener: RequestListener, test: (url: string) => Promise<void>): Promise<void> {
	const server = createServer(listener);
	try {
		await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
		await test("http://127.0.0.1:" + (server.address() as AddressInfo).port + "/");
	} finally { server.closeAllConnections(); server.close(); }
}

it("reads the cumulative drop count and rejects a counter that is not a whole number", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json; charset=utf-8");
		response.end(JSON.stringify({ records: [Record], dropped: 3 }));
	}, async url => {
		expect(await ReadProjectLogs(url)).toEqual({ records: [Record], dropped: 3 });
	});
	for (const dropped of [-1, 1.5, "3"]) {
		await WithServer((_request, response) => {
			response.setHeader("Content-Type", "application/json");
			response.end(JSON.stringify({ records: [Record], dropped }));
		}, async url => { await expect(ReadProjectLogs(url)).rejects.toThrow("invalid"); });
	}
});

it("reads records newer than the cursor from the project log endpoint", async () => {
	const seen: string[] = [];
	await WithServer((request, response) => {
		seen.push(request.url ?? "");
		expect(request.method).toBe("GET");
		response.setHeader("Content-Type", "application/json; charset=utf-8");
		const after = new URL(request.url ?? "", "http://127.0.0.1").searchParams.get("after");
		const records = after === "1"
			? [{ ...Record, Sequence: 2, Message: "Saved" }]
			: [Record];
		response.end(JSON.stringify({ records, ignored: true }));
	}, async url => {
		expect(await ReadProjectLogs(url)).toEqual({ records: [Record], dropped: 0 });
		expect(await ReadProjectLogs(url, 1)).toEqual({
			records: [{ ...Record, Sequence: 2, Message: "Saved" }], dropped: 0,
		});
	});
	expect(seen).toEqual(["/__cse/logs?after=0", "/__cse/logs?after=1"]);
});

it("rejects a JSON array body", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end("[]");
	}, async url => { await expect(ReadProjectLogs(url)).rejects.toThrow("invalid"); });
});

it.each([
	null, { records: null }, { records: [null] }, { records: [1] }, { records: [[]] },
	{ records: [{ ...Record, Extra: 1 }] },
	{ records: [{ ...Record, Origin: "Unknown" }] },
	{ records: [{ ...Record, Origin: null }] },
	{ records: [{ ...Record, SourceFile: "Player.ts" }] },
	{ records: [{ ...Record, SourceLine: 3 }] },
	{ records: [{ ...Record, SourceFile: "Player.ts", SourceLine: 0 }] },
	{ records: [{ ...Record, SourceFile: "x".repeat(513), SourceLine: 1 }] },
	{ records: [{ ...Record, Stack: "x".repeat(2049) }] },
	{ records: [{ ...Record, Stack: "bad\u0000stack" }] }, { records: [{ ...Record, Sequence: 0 }] },
	{ records: [{ ...Record, Sequence: 1.5 }] }, { records: [{ ...Record, Severity: "Trace" }] },
	{ records: [{ ...Record, Time: "" }] }, { records: [{ ...Record, Time: "x".repeat(41) }] },
	{ records: [{ ...Record, Message: "bad\nline" }] }, { records: [{ ...Record, Category: "" }] },
	{ records: [{ ...Record, Project: "" }] }, { records: [{ ...Record }, { ...Record }] },
	{ records: [{ ...Record, Sequence: "1" }] }, { records: [{ ...Record, Severity: 1 }] },
	{ records: [{ Sequence: 1, Severity: "Info", Category: "Server", Message: "ready", Project: "Moon.cseproject" }] },
	"nope", {},
	{ records: [{ ...Record, Sequence: 2 }, { ...Record, Sequence: 2 }] },
	{ records: Array.from({ length: 257 }, () => ({ ...Record })) },
])("rejects a malformed project log %j", async body => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(body));
	}, async url => { await expect(ReadProjectLogs(url)).rejects.toThrow("invalid"); });
});

it("rejects a record that is not newer than the cursor", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ records: [Record] }));
	}, async url => { await expect(ReadProjectLogs(url, 1)).rejects.toThrow("invalid"); });
});

it.each([-1, 1.5, Number.NaN])("rejects a bad cursor %s before fetching", async after => {
	let requests = 0;
	await WithServer((_request, response) => {
		requests++;
		response.end("{}");
	}, async url => { await expect(ReadProjectLogs(url, after)).rejects.toThrow("invalid"); });
	expect(requests).toBe(0);
});

it.each([[500, "application/json"], [200, "text/html"], [204, "application/json"], [200, null]] as const)(
	"rejects non-JSON or failed response %s / %s", async (code, type) => {
		await WithServer((_request, response) => {
			response.statusCode = code;
			if (type) response.setHeader("Content-Type", type);
			response.end(JSON.stringify({ records: [Record] }));
		}, async url => { await expect(ReadProjectLogs(url)).rejects.toThrow("did not return JSON"); });
	},
);

it("rejects oversize bodies before parsing", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end("x".repeat(ProjectLogFeedBytes + 1));
	}, async url => { await expect(ReadProjectLogs(url)).rejects.toThrow("too large"); });
});

it("does not follow redirects", async () => {
	let requests = 0;
	await WithServer((_request, response) => {
		requests++;
		response.writeHead(302, { Location: "/other" }).end();
	}, async url => { await expect(ReadProjectLogs(url)).rejects.toThrow(); });
	expect(requests).toBe(1);
});

it("accepts an empty page and a gap in sequence numbers", async () => {
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ records: [{ ...Record, Sequence: 4 }, { ...Record, Sequence: 9, Severity: "Warning" }] }));
	}, async url => expect(await ReadProjectLogs(url, 3)).toEqual({
		records: [
			{ ...Record, Sequence: 4 }, { ...Record, Sequence: 9, Severity: "Warning" },
		],
		dropped: 0,
	}));
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify({ records: [] }));
	}, async url => expect(await ReadProjectLogs(url, 4)).toEqual({ records: [], dropped: 0 }));
});

it("accepts a complete bounded page with structured metadata and escaped Unicode", async () => {
	const records = Array.from({ length: 256 }, (_, i) => ({
		...Record, Sequence: i + 1,
		Project: "\ud800".repeat(1024), Message: "\ud800".repeat(1024),
		SourceFile: "\ud800".repeat(512), SourceLine: Number.MAX_SAFE_INTEGER,
		Stack: "\ud800".repeat(2048), Origin: "CSharp",
	}));
	const body = JSON.stringify({ records, dropped: 7 });
	expect(Buffer.byteLength(body)).toBeGreaterThan(786432);
	expect(Buffer.byteLength(body)).toBeLessThanOrEqual(ProjectLogFeedBytes);
	await WithServer((_request, response) => {
		response.setHeader("Content-Type", "application/json");
		response.end(body);
	}, async url => expect(await ReadProjectLogs(url)).toEqual({ records, dropped: 7 }));
});
