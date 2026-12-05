// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { reactive } from "vue";
import { expect, it, vi } from "vitest";
import GameHost from "../UIComponents/GameHost.vue";

it("keeps one isolated game while hidden and destroys it when cleared", async () => {
	const view = mount(GameHost, { props: { url: "http://127.0.0.1:4321/", active: true } });
	const frame = view.get("iframe");
	expect(frame.attributes("credentialless")).toBeDefined();
	expect(frame.attributes("allow")).toContain("cross-origin-isolated");
	expect(frame.attributes("title")).toBe("Game preview");
	await view.setProps({ active: false });
	expect(view.get("iframe").element).toBe(frame.element);
	expect(view.get("iframe").attributes("style")).toContain("display: none");
	await view.setProps({ active: true });
	expect(view.get("iframe").element).toBe(frame.element);
	await view.setProps({ url: "" });
	expect(view.find("iframe").exists()).toBe(false);
	await view.setProps({ url: "https://example.com/" });
	expect(view.find("iframe").exists()).toBe(false);
	view.unmount();
});

it("creates no game document in idle editors and stops only the selected session", async () => {
	const moon = mount(GameHost, { props: { active: true } });
	const sun = mount(GameHost, { props: { active: true } });
	try {
		expect(moon.find("iframe").exists()).toBe(false);
		expect(sun.find("iframe").exists()).toBe(false);
		await moon.setProps({ url: "http://127.0.0.1:4321/" });
		expect(moon.get("iframe").attributes("src")).toContain("127.0.0.1:4321/");
		expect(sun.find("iframe").exists()).toBe(false);
		await sun.setProps({ url: "http://127.0.0.1:4322/" });
		const sunFrame = sun.get("iframe").element;
		await moon.setProps({ url: "" });
		expect(moon.find("iframe").exists()).toBe(false);
		expect(sun.get("iframe").element).toBe(sunFrame);
		await sun.setProps({ url: "" });
		expect(sun.find("iframe").exists()).toBe(false);
	} finally { moon.unmount(); sun.unmount(); }
});

it("sends pause requests and accepts replies only from the preview", async () => {
	const origin = "http://127.0.0.1:4321";
	const view = mount(GameHost, {
		attachTo: document.body, props: { url: origin },
	});
	try {
		const child = view.get("iframe").element.contentWindow!;
		const post = vi.spyOn(child, "postMessage");
		const ready = { type: "cse-editor-preview-ready" };
		const reply = { type: "cse-editor-preview-result", id: 7, ok: true };
		const receive = (data: unknown, source: Window, sender: string) => {
			window.dispatchEvent(new MessageEvent("message", { data, source, origin: sender }));
		};
		receive(ready, child, "http://127.0.0.1:4322");
		expect(view.emitted("previewReady")).toBeUndefined();
		receive(ready, child, origin);
		expect(view.emitted("previewReady")).toHaveLength(1);
		await view.setProps({ pauseRequest: { id: 7, paused: true } });
		expect(post).toHaveBeenCalledWith(
			{ type: "cse-editor-preview-request", id: 7, paused: true }, origin,
		);
		receive(reply, window, origin);
		receive({ ...reply, id: 6 }, child, origin);
		expect(view.emitted("previewResult")).toBeUndefined();
		receive(reply, child, origin);
		expect(view.emitted("previewResult")).toEqual([[reply]]);
		const snapshot = { sceneId: "axes", entities: [] };
		await view.setProps({ poseRequest: { id: 3 } });
		expect(post).toHaveBeenCalledWith({ type: "cse-editor-preview-pose-request", id: 3 }, origin);
		receive({ type: "cse-editor-preview-poses", id: 3, snapshot }, window, origin);
		receive({ type: "cse-editor-preview-poses", id: 4, snapshot }, child, origin);
		expect(view.emitted("previewPoses")).toBeUndefined();
		receive({ type: "cse-editor-preview-poses", id: 3, snapshot }, child, origin);
		expect(view.emitted("previewPoses")).toEqual([[{ id: 3, snapshot }]]);
	} finally { view.unmount(); }
});

it("settles unanswered requests independently and releases pending work on unmount", async () => {
	vi.useFakeTimers();
	const view = mount(GameHost, {
		attachTo: document.body, props: { url: "http://127.0.0.1:4321" },
	});
	const child = view.get("iframe").element.contentWindow!;
	const post = vi.spyOn(child, "postMessage").mockImplementation(() => {});
	let unmounted = false;
	try {
		await view.setProps({ pauseRequest: { id: 7, paused: true }, poseRequest: { id: 3 } });
		await vi.advanceTimersByTimeAsync(4000);
		expect(view.emitted("previewPoses")).toEqual([[{ id: 3, snapshot: null }]]);
		expect(view.emitted("previewResult")).toBeUndefined();

		await vi.advanceTimersByTimeAsync(8000);
		expect(view.emitted("previewResult")).toEqual([[{ id: 7, ok: false }]]);

		const request = { sceneId: "moon", sourceIndex: 0, localEntityId: "player", componentName: "Player", field: "Health" };
		await view.setProps({ inspectorRequest: { id: 10, request } });
		await vi.advanceTimersByTimeAsync(4000);
		expect(view.emitted("previewInspector")).toEqual([[{ id: 10, snapshot: null }]]);
		await view.setProps({ inspectorRequest: { id: 11, request } });
		await view.setProps({ url: "" });
		await vi.advanceTimersByTimeAsync(4000);
		expect(view.emitted("previewInspector")).toHaveLength(1);

		await view.setProps({ url: "http://127.0.0.1:4321" });
		await vi.runOnlyPendingTimersAsync();
		vi.spyOn(view.get("iframe").element.contentWindow!, "postMessage").mockImplementation(() => {});
		await view.setProps({ pauseRequest: { id: 8, paused: false },
			poseRequest: { id: 4 }, inspectorRequest: { id: 12, request } });
		expect(vi.getTimerCount()).toBe(3);
		view.unmount();
		unmounted = true;
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		if (!unmounted) view.unmount();
		post.mockRestore();
		vi.useRealTimers();
	}
});

it("accepts one bounded Inspector response for the current request and preview", async () => {
	const origin = "http://127.0.0.1:4321";
	const view = mount(GameHost, { attachTo: document.body, props: { url: origin } });
	try {
		const child = view.get("iframe").element.contentWindow!;
		const post = vi.spyOn(child, "postMessage");
		const request = { sceneId: "moon", sourceIndex: 0, localEntityId: "player", componentName: "Player", field: "Health" };
		post.mockImplementation(message => { structuredClone(message); });
		await view.setProps({ inspectorRequest: reactive({ id: 1, request }) });
		expect(post).toHaveBeenCalledWith({ type: "cse-editor-preview-inspector-request", id: 1, request }, origin);
		await view.setProps({ inspectorRequest: { id: 2, request } });
		const receive = (id: number, snapshot: unknown, source = child, sender = origin) => {
			window.dispatchEvent(new MessageEvent("message", {
				data: { type: "cse-editor-preview-inspector-result", id, snapshot }, source, origin: sender,
			}));
		};
		receive(1, { value: 42 });
		receive(2, { value: new Date() });
		receive(2, { value: 42 }, window);
		receive(2, { value: 42 }, child, origin + "0");
		expect(view.emitted("previewInspector")).toBeUndefined();
		receive(2, { value: { levels: [0, { enabled: false }] } });
		receive(2, { value: 42 });
		expect(view.emitted("previewInspector")).toEqual([[{ id: 2, snapshot: { value: { levels: [0, { enabled: false }] } } }]]);
	} finally { view.unmount(); }
});

it("posts a drain request only to the preview and accepts its result", async () => {
	const origin = "http://127.0.0.1:4321";
	const view = mount(GameHost, { attachTo: document.body, props: { url: origin } });
	try {
		const child = view.get("iframe").element.contentWindow!;
		const post = vi.spyOn(child, "postMessage");
		const receive = (data: unknown, source: Window, sender: string) => {
			window.dispatchEvent(new MessageEvent("message", { data, source, origin: sender }));
		};
		await view.setProps({ drainRequest: 4 });
		expect(post).toHaveBeenCalledWith(
			{ type: "cse-editor-preview-drain-request", id: 4 }, origin,
		);
		receive({ type: "cse-editor-preview-drain-result", id: 4, ok: false }, window, origin);
		receive({ type: "cse-editor-preview-drain-result", id: 5, ok: true }, child, origin);
		expect(view.emitted("previewDrain")).toBeUndefined();
		receive({ type: "cse-editor-preview-drain-result", id: 4, ok: false }, child, origin);
		expect(view.emitted("previewDrain")).toEqual([[{ id: 4, ok: false }]]);
	} finally { view.unmount(); }
});

it("posts a method body to the same preview document", async () => {
	const origin = "http://127.0.0.1:4321";
	const view = mount(GameHost, {
		attachTo: document.body, props: { url: origin },
	});
	try {
		const frame = view.get("iframe").element;
		const src = frame.getAttribute("src");
		const child = frame.contentWindow!;
		const post = vi.spyOn(child, "postMessage");
		const request = {
			id: 6, componentName: "Counter", methodName: "Read",
			body: "return this.Value + 3;",
		};
		await view.setProps({ methodRequest: request });
		expect(view.get("iframe").element).toBe(frame);
		expect(frame.getAttribute("src")).toBe(src);
		expect(post).toHaveBeenCalledWith({
			type: "cse-editor-preview-method-request",
			id: 6, componentName: "Counter", methodName: "Read",
			body: "return this.Value + 3;",
		}, origin);
		const receive = (
			data: unknown, source: Window, sender: string,
		) => {
			window.dispatchEvent(new MessageEvent("message", {
				data, source, origin: sender,
			}));
		};
		receive({
			type: "cse-editor-preview-method-result",
			id: 6, result: "applied",
		}, window, origin);
		receive({
			type: "cse-editor-preview-method-result",
			id: 5, result: "applied",
		}, child, origin);
		receive({
			type: "cse-editor-preview-method-result",
			id: 6, result: "nope",
		}, child, origin);
		expect(view.emitted("previewMethodBody")).toBeUndefined();
		receive({
			type: "cse-editor-preview-method-result",
			id: 6, result: "applied",
		}, child, origin);
		expect(view.emitted("previewMethodBody")).toEqual([[{
			id: 6, result: "applied",
		}]]);
	} finally { view.unmount(); }
});

it("routes the saved managed source and keeps managed replies paired to it", async () => {
	const origin = "http://127.0.0.1:4321";
	const view = mount(GameHost, { attachTo: document.body, props: { url: origin } });
	try {
		const frame = view.get("iframe").element;
		const child = frame.contentWindow!;
		const post = vi.spyOn(child, "postMessage");
		const request = { id: 8, source: "Source/Counter.cs", text: "class Counter {}" };
		await view.setProps({ methodRequest: request });
		expect(post).toHaveBeenCalledWith({ type: "cse-managed-method-save", ...request }, origin);
		const receive = (type: string, id: number, sender: string) => {
			window.dispatchEvent(new MessageEvent("message", {
				data: { type, id, result: "deferred" }, source: child, origin: sender,
			}));
		};
		receive("cse-editor-preview-method-result", 8, origin);
		receive("cse-managed-method-result", 7, origin);
		receive("cse-managed-method-result", 8, "http://127.0.0.1:4322");
		expect(view.emitted("previewMethodBody")).toBeUndefined();
		receive("cse-managed-method-result", 8, origin);
		expect(view.emitted("previewMethodBody")).toEqual([[{ id: 8, result: "managed-deferred" }]]);
		expect(view.get("iframe").element).toBe(frame);
	} finally { view.unmount(); }
});

it("reports a method body deferred when the preview does not answer", async () => {
	vi.useFakeTimers();
	const view = mount(GameHost, {
		attachTo: document.body, props: { url: "http://127.0.0.1:4321" },
	});
	let unmounted = false;
	try {
		const child = view.get("iframe").element.contentWindow!;
		vi.spyOn(child, "postMessage").mockImplementation(() => {});
		await view.setProps({
			methodRequest: {
				id: 2, componentName: "Counter", methodName: "Read",
				body: "return 1;",
			},
		});
		expect(vi.getTimerCount()).toBe(1);
		view.unmount();
		unmounted = true;
		expect(vi.getTimerCount()).toBe(0);

		const again = mount(GameHost, {
			attachTo: document.body, props: { url: "http://127.0.0.1:4321" },
		});
		try {
			vi.spyOn(
				again.get("iframe").element.contentWindow!, "postMessage",
			).mockImplementation(() => {});
			await again.setProps({
				methodRequest: {
					id: 3, componentName: "Counter", methodName: "Read",
					body: "return 1;",
				},
			});
			await vi.advanceTimersByTimeAsync(4000);
			expect(again.emitted("previewMethodBody")).toEqual([[{
				id: 3, result: "deferred",
			}]]);
		} finally { again.unmount(); }
	} finally {
		if (!unmounted) view.unmount();
		vi.useRealTimers();
	}
});
