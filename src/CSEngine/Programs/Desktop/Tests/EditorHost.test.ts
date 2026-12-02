// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { EditorFreePort, EditorHost, EditorPageResponds, type EditorSpawn } from "../Source/Main/EditorHost";

function FakeChild() {
	const handlers = new Map<string, (value?: unknown) => void>();
	const child = {
		exitCode: null as number | null,
		pid: undefined as number | undefined,
		once(event: string, handler: (value?: unknown) => void) { handlers.set(event, handler); },
		kill() { child.exitCode = 1; },
		emit(event: string, value?: unknown) {
			if (event === "exit") child.exitCode = (value as number | null) ?? 0;
			handlers.get(event)?.(value);
		},
	};
	return child;
}

function Host(options: {
	Spawn?: EditorSpawn;
	Port?: () => Promise<number>;
	Responds?: (url: string) => Promise<boolean>;
	Attempts?: number;
	IntervalMs?: number;
	PresetUrl?: string;
	PrepareGame?: (file: string) => Promise<unknown>;
	ReleaseGame?: (file: string) => void;
	ReportGamePreparationError?: (file: string, error: unknown) => void;
	Directory?: string;
}) {
	const opened: string[] = [];
	const closed: (() => void)[] = [];
	const host = new EditorHost({
		Directory: options.Directory ?? "/editor",
		Open: (url, onClosed?: () => void) => { opened.push(url); closed.push(onClosed ?? (() => undefined)); },
		PresetUrl: options.PresetUrl,
		PrepareGame: options.PrepareGame,
		ReleaseGame: options.ReleaseGame,
		ReportGamePreparationError: options.ReportGamePreparationError,
		Spawn: options.Spawn,
		Port: options.Port,
		Responds: options.Responds,
		Attempts: options.Attempts,
		IntervalMs: options.IntervalMs,
	});
	return { host, opened, closed };
}

describe("the editor host", () => {
	it("releases game preparation only when the last editor window closes, and ignores stale closes", async () => {
		const release = vi.fn();
		const children: ReturnType<typeof FakeChild>[] = [];
		const { host, closed } = Host({
			PrepareGame: async () => undefined,
			ReleaseGame: release,
			Spawn: () => {
				const child = FakeChild(); children.push(child);
				return child as unknown as ChildProcess;
			},
			Port: async () => 4311,
			Responds: async () => true,
		});
		try {
			await host.Open("/games/Moon/Moon.cseproject");
			await host.Open("/games/Moon/Moon.cseproject");
			closed[0]!();
			expect(release).not.toHaveBeenCalled();
			await host.Open("/games/Sun/Sun.cseproject");
			expect(release).toHaveBeenCalledTimes(1);
			expect(release).toHaveBeenLastCalledWith(expect.stringMatching(/Moon\.cseproject$/));
			closed[1]!();
			expect(release).toHaveBeenCalledTimes(1);
			closed[2]!();
			expect(release).toHaveBeenCalledTimes(2);
			expect(release).toHaveBeenLastCalledWith(expect.stringMatching(/Sun\.cseproject$/));
			expect(children.map(child => child.exitCode)).toEqual([1, 1]);
		} finally { host.Dispose(); }
	});

	it("releases game preparation when opening the editor fails", async () => {
		const prepare = vi.fn(async () => undefined);
		const release = vi.fn();
		const { host } = Host({
			PrepareGame: prepare, ReleaseGame: release,
			Spawn: () => FakeChild() as unknown as ChildProcess,
			Port: async () => 4311,
			Responds: async () => false,
			Attempts: 1, IntervalMs: 0,
		});
		try {
			await expect(host.Open("/games/Moon/Moon.cseproject")).rejects.toThrow("did not answer");
			expect(prepare).toHaveBeenCalledOnce();
			expect(release).toHaveBeenCalledWith(expect.stringMatching(/Moon\.cseproject$/));
		} finally { host.Dispose(); }
	});

	it("starts game preparation before editor readiness without waiting for it", async () => {
		let finish!: () => void;
		const preparation = new Promise<void>(resolve => { finish = resolve; });
		const prepare = vi.fn(() => preparation);
		const file = "/games/Moon/Moon.cseproject";
		const { host, opened } = Host({
			PrepareGame: prepare,
			Spawn: () => FakeChild() as unknown as ChildProcess,
			Port: async () => 4311,
			Responds: async () => {
				expect(prepare).toHaveBeenCalledOnce();
				return true;
			},
		});
		try {
			await host.Open(file);
			expect(prepare.mock.calls).toHaveLength(1);
			expect(opened).toEqual(["http://127.0.0.1:4311/"]);
		} finally { finish(); host.Dispose(); }
	});

	it("reports game preparation failure without blocking editing", async () => {
		const failure = new Error("game compilation failed");
		const report = vi.fn();
		const { host, opened } = Host({
			PrepareGame: async () => { throw failure; },
			ReportGamePreparationError: report,
			Spawn: () => FakeChild() as unknown as ChildProcess,
			Port: async () => 4311,
			Responds: async () => true,
		});
		try {
			await host.Open("/games/Moon/Moon.cseproject");
			await vi.waitFor(() => expect(report).toHaveBeenCalledWith(expect.stringMatching(/Moon\.cseproject$/), failure));
			expect(opened).toEqual(["http://127.0.0.1:4311/"]);
		} finally { host.Dispose(); }
	});

	it("rejects a request queued after disposal even with a preset URL", async () => {
		const { host, opened } = Host({ PresetUrl: "http://127.0.0.1:5179/" });
		host.Dispose();
		await expect(host.Open("/games/Moon/Moon.cseproject")).rejects.toThrow("The editor host is closed");
		expect(opened).toEqual([]);
	});

	it("does not publish a URL if disposal wins after server readiness", async () => {
		const child = FakeChild();
		const { host, opened } = Host({
			Spawn: () => child as unknown as ChildProcess,
			Port: async () => 4311,
			Responds: async () => {
				// Readiness resolves before disposal, and Open resumes after it.
				queueMicrotask(() => queueMicrotask(() => host.Dispose()));
				return true;
			},
		});
		await expect(host.Open("/games/Moon/Moon.cseproject")).rejects.toThrow("The editor host is closed");
		expect(child.exitCode).toBe(1);
		expect(opened).toEqual([]);
	});

	it("stops after an exit between readiness polls", async () => {
		const child = FakeChild();
		const responds = vi.fn(async () => {
			setTimeout(() => child.emit("exit", 3), 0);
			return false;
		});
		const { host, opened } = Host({
			Spawn: () => child as unknown as ChildProcess,
			Port: async () => 4311,
			Responds: responds,
			Attempts: 2,
			IntervalMs: 15,
		});
		await expect(host.Open("/games/Moon/Moon.cseproject")).rejects.toThrow("The editor did not start: the editor exited with code 3");
		expect(responds).toHaveBeenCalledOnce();
		expect(opened).toEqual([]);
	});

	it("does not open when the server exits during a readiness request", async () => {
		const child = FakeChild();
		const { host, opened } = Host({
			Spawn: () => child as unknown as ChildProcess,
			Port: async () => 4311,
			Responds: async () => { child.emit("exit", 3); return true; },
		});
		await expect(host.Open("/games/Moon/Moon.cseproject")).rejects.toThrow("the editor exited with code 3");
		expect(opened).toEqual([]);
		host.Dispose();
	});
	it("does not open after disposal during a readiness request", async () => {
		let release!: (ready: boolean) => void;
		const response = new Promise<boolean>((resolve) => { release = resolve; });
		const child = FakeChild();
		const responds = vi.fn(() => response);
		const { host, opened } = Host({ Spawn: () => child as unknown as ChildProcess, Port: async () => 4311, Responds: responds });
		const pending = host.Open("/games/Moon/Moon.cseproject");
		await vi.waitFor(() => expect(responds).toHaveBeenCalled());
		host.Dispose();
		release(true);
		await expect(pending).rejects.toThrow("the editor host is closed");
		expect(child.exitCode).toBe(1);
		expect(opened).toEqual([]);
	});
	it("does not start or open after disposal while choosing a port", async () => {
		let release!: (port: number) => void;
		const port = new Promise<number>((resolve) => { release = resolve; });
		const spawn = vi.fn() as unknown as EditorSpawn;
		const { host, opened } = Host({ Spawn: spawn, Port: () => port });
		const pending = host.Open("/games/Moon/Moon.cseproject");
		await Promise.resolve();
		host.Dispose();
		release(4311);
		await expect(pending).rejects.toThrow("The editor host is closed");
		expect(spawn).not.toHaveBeenCalled();
		expect(opened).toEqual([]);
	});
	it("never inherits browser automation opt-in into the normal desktop editor host", async () => {
		vi.stubEnv("CSE_EDITOR_BROWSER_TEST", "1");
		try {
			const spawn: EditorSpawn = (_command, _args, options) => {
				expect(options.env["CSE_EDITOR_BROWSER_TEST"]).toBe("0");
				return FakeChild() as unknown as ChildProcess;
			};
			const { host } = Host({ Spawn: spawn, Port: async () => 4311, Responds: async () => true });
			try { await host.Open("/games/Moon/Moon.cseproject"); }
			finally { host.Dispose(); }
		} finally { vi.unstubAllEnvs(); }
	});

	it("starts Vite in the project folder, shows it, and reuses that server for the same project", async () => {
		const calls: { args: readonly string[]; cwd: string; project: string | undefined; shell: boolean; detached: boolean; windowsHide: boolean; }[] = [];
		const children: ReturnType<typeof FakeChild>[] = [];
		let gate: () => void = () => undefined;
		const pending = new Promise<void>((resolve) => { gate = resolve; });
		const spawn: EditorSpawn = (_command, args, options) => {
			calls.push({
				args, cwd: options.cwd, project: options.env["CSE_EDITOR_PROJECT"],
				shell: options.shell, detached: options.detached, windowsHide: options.windowsHide,
			});
			const child = FakeChild();
			children.push(child);
			return child as unknown as ChildProcess;
		};
		const { host, opened } = Host({
			Spawn: spawn,
			Port: async () => 4311,
			Responds: async () => { await pending; return true; },
		});
		const first = host.Open("/games/Moon/Moon.cseproject");
		const second = host.Open("/games/Moon/Moon.cseproject");
		gate();
		await first;
		await second;
		expect(opened).toEqual(["http://127.0.0.1:4311/", "http://127.0.0.1:4311/"]);
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({
			args: ["exec", "vite", "--host", "127.0.0.1", "--port", "4311", "--strictPort"],
			cwd: "/editor",
			shell: process.platform === "win32",
			detached: process.platform !== "win32",
			windowsHide: true,
		});
		expect(calls[0]!.project).toMatch(/[\\/]Moon$/);
		host.Dispose();
		expect(children[0]!.exitCode).toBe(1);
		host.Dispose();
	});

	it("starts again for another project, and on Linux pnpm is not run through the shell", async () => {
		const calls: { shell: boolean; detached: boolean; project: string | undefined; }[] = [];
		const spawn: EditorSpawn = (_command, _args, options) => {
			calls.push({ shell: options.shell, detached: options.detached, project: options.env["CSE_EDITOR_PROJECT"] });
			return FakeChild() as unknown as ChildProcess;
		};
		const { host, opened } = Host({ Spawn: spawn, Port: async () => 4312, Responds: async () => true, Attempts: 3, IntervalMs: 0 });
		const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
		Object.defineProperty(process, "platform", { value: "win32" });
		try {
			await host.Open("/games/Moon/Moon.cseproject");
			Object.defineProperty(process, "platform", { value: "linux" });
			await host.Open("/games/Other/Other.cseproject");
		} finally {
			Object.defineProperty(process, "platform", platform);
		}
		expect(opened).toEqual(["http://127.0.0.1:4312/", "http://127.0.0.1:4312/"]);
		expect(calls[0]).toMatchObject({ shell: true, detached: false });
		expect(calls[1]).toMatchObject({ shell: false, detached: true });
		expect(calls[1]!.project).toMatch(/[\\/]Other$/);
		host.Dispose();
	});

	it("reports a spawn error, an early exit, and a server that never answers", async () => {
		const fail = (emit: (child: ReturnType<typeof FakeChild>) => void, attempts = 2) => {
			const { host } = Host({
				Spawn: () => {
					const child = FakeChild();
					queueMicrotask(() => emit(child));
					return child as unknown as ChildProcess;
				},
				Port: async () => 9,
				Responds: async () => false,
				Attempts: attempts,
				IntervalMs: 0,
			});
			return host;
		};
		await expect(fail((child) => { child.emit("error", new Error("pnpm missing")); child.emit("exit", 1); }).Open("/p/P.cseproject")).rejects.toThrow("The editor did not start: pnpm missing");
		await expect(fail((child) => child.emit("exit", 3)).Open("/p/P.cseproject")).rejects.toThrow("The editor did not start: the editor exited with code 3");
		await expect(fail(() => undefined, 1).Open("/p/P.cseproject")).rejects.toThrow("The editor did not answer in 0 seconds");
	});

	it("a preset URL opens at once, and a failed open does not block the next one", async () => {
		const preset = Host({ PresetUrl: "http://127.0.0.1:5179/", Spawn: () => { throw new Error("should not spawn"); } });
		await preset.host.Open("/games/Moon/Moon.cseproject");
		expect(preset.opened).toEqual(["http://127.0.0.1:5179/"]);
		const child = FakeChild();
		let answer = false;
		const { host, opened } = Host({
			Spawn: () => { child.exitCode = null; return child as unknown as ChildProcess; },
			Port: async () => 4400,
			Responds: async () => answer,
			Attempts: 1,
			IntervalMs: 0,
		});
		await expect(host.Open("/p/P.cseproject")).rejects.toThrow("did not answer");
		answer = true;
		await host.Open("/games/Next/Next.cseproject");
		expect(opened).toEqual(["http://127.0.0.1:4400/"]);
		host.Dispose();
	});

	it("picks a free port when the caller does not", async () => {
		const { host, opened } = Host({ Spawn: () => FakeChild() as unknown as ChildProcess, Responds: async () => true });
		await host.Open("/games/Moon/Moon.cseproject");
		expect(opened[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
		host.Dispose();
	});

	it("uses Node's spawn when the caller does not replace it", async () => {
		vi.resetModules();
		const child = FakeChild();
		vi.doMock("node:child_process", async () => {
			const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
			return { ...actual, spawn: vi.fn(() => child) };
		});
		const { EditorHost: Fresh } = await import("../Source/Main/EditorHost");
		const opened: string[] = [];
		const server = createServer((_request, response) => { response.statusCode = 204; response.end(); });
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const port = (server.address() as AddressInfo).port;
		try {
			const host = new Fresh({ Directory: process.cwd(), Open: (url) => opened.push(url), Port: async () => port, Attempts: 2, IntervalMs: 0 });
			await host.Open("/games/Moon/Moon.cseproject");
			expect(opened).toEqual([`http://127.0.0.1:${port}/`]);
			host.Dispose();
		} finally {
			server.close();
			vi.doUnmock("node:child_process");
			vi.resetModules();
		}
	});
});

describe("a free port and a page that answers", () => {
	it("finds a port and tells a live page from a refusal, an error and a silence", async () => {
		const port = await EditorFreePort();
		expect(port).toBeGreaterThan(0);
		const listen = (status: number) => new Promise<number>((resolve) => {
			const server = createServer((_request, response) => { response.statusCode = status; response.end("x"); });
			server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
			server.unref();
		});
		expect(await EditorPageResponds(`http://127.0.0.1:${await listen(200)}/`, 200)).toBe(true);
		expect(await EditorPageResponds(`http://127.0.0.1:${await listen(404)}/`, 200)).toBe(false);
		expect(await EditorPageResponds(`http://127.0.0.1:${await listen(503)}/`, 200)).toBe(false);
		expect(await EditorPageResponds("http://127.0.0.1:1/", 50)).toBe(false);
		const hung = createServer(() => undefined);
		await new Promise<void>((resolve) => hung.listen(0, "127.0.0.1", () => resolve()));
		expect(await EditorPageResponds(`http://127.0.0.1:${(hung.address() as AddressInfo).port}/`, 30)).toBe(false);
		await new Promise((resolve) => setTimeout(resolve, 20));
		hung.close();
	});
});
