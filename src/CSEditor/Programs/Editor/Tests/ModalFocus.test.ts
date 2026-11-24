import { DialogService, NewLayout } from "@cse/ui";
import { nextTick } from "vue";
import { expect, it, onTestFinished, vi } from "vitest";
import { FocusModal } from "../Source/ModalFocus";

function Press(code: string, modifiers: KeyboardEventInit = {}) {
	const event = new KeyboardEvent("keydown", { code, cancelable: true, ...modifiers });
	window.dispatchEvent(event);
	return event.defaultPrevented;
}

it("traps keyboard focus only for the active modal and restores its invoking control", async () => {
	const fixture = document.createElement("div");
	fixture.innerHTML = '<button>Open</button><section data-name="Root"><div role="dialog"><button>First</button><input><button>Hidden</button><button disabled>Disabled</button></div></section>';
	document.body.append(fixture);
	const [opener, first, hidden] = fixture.querySelectorAll("button");
	const last = fixture.querySelector("input")!;
	for (const control of [first!, last]) {
		vi.spyOn(control, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
	}
	const dialogs = new DialogService();
	const closed = dialogs.ShowDialog(NewLayout("Preferences"));
	const modal = dialogs.Open[0]!.Document!;
	onTestFinished(() => {
		for (const entry of [...dialogs.Open].reverse()) entry.Document?.Close();
		fixture.remove();
	});
	opener!.focus();
	const save = vi.fn();
	FocusModal(modal, "Root", save);
	await nextTick();
	expect(document.activeElement).toBe(first);
	const role = fixture.querySelector('[role="dialog"]')!;
	expect(role.getAttribute("aria-modal")).toBe("true");
	expect(role.getAttribute("aria-label")).toBe("Preferences");

	expect(Press("Tab")).toBe(false);
	expect(Press("Tab", { shiftKey: true })).toBe(true);
	expect(document.activeElement).toBe(last);
	expect(Press("Tab")).toBe(true);
	expect(document.activeElement).toBe(first);
	hidden!.focus();
	expect(Press("Tab")).toBe(true);
	expect(document.activeElement).toBe(first);
	expect(Press("KeyS")).toBe(false);
	expect(Press("KeyS", { ctrlKey: true })).toBe(true);
	expect(Press("KeyS", { metaKey: true })).toBe(true);
	expect(save).toHaveBeenCalledTimes(2);

	void dialogs.ShowDialog(NewLayout("Nested"));
	expect(Press("KeyS", { ctrlKey: true })).toBe(false);
	expect(save).toHaveBeenCalledTimes(2);
	dialogs.Open.at(-1)!.Document!.Close();
	modal.Close();
	await closed;
	await nextTick();
	expect(document.activeElement).toBe(opener);
	expect(Press("KeyS", { ctrlKey: true })).toBe(false);
	expect(save).toHaveBeenCalledTimes(2);
});

it("handles a missing modal root and does not restore a removed invoking control", async () => {
	const opener = document.createElement("button");
	document.body.append(opener);
	opener.focus();
	const focus = vi.spyOn(opener, "focus");
	const dialogs = new DialogService();
	const closed = dialogs.ShowDialog(NewLayout("Tool"));
	const modal = dialogs.Open[0]!.Document!;
	onTestFinished(() => {
		modal.Close();
		opener.remove();
	});
	FocusModal(modal, "MissingRoot");
	await nextTick();
	expect(Press("KeyS", { ctrlKey: true })).toBe(false);
	expect(Press("Tab", { shiftKey: true })).toBe(true);
	opener.remove();
	modal.Close();
	await closed;
	await nextTick();
	expect(focus).not.toHaveBeenCalled();
});

it("gives a plain modal root its role and handles a non-HTML invoker", async () => {
	const fixture = document.createElement("div");
	fixture.innerHTML = '<svg tabindex="0"></svg><section data-name="Plain"></section>';
	document.body.append(fixture);
	const opener = fixture.querySelector("svg")!;
	opener.focus();
	expect(document.activeElement).toBe(opener);
	const dialogs = new DialogService();
	const closed = dialogs.ShowDialog(NewLayout("Plain"));
	const modal = dialogs.Open[0]!.Document!;
	onTestFinished(() => {
		modal.Close();
		fixture.remove();
	});
	FocusModal(modal, "Plain");
	await nextTick();
	expect(fixture.querySelector("section")?.getAttribute("role")).toBe("dialog");
	modal.Close();
	await closed;
});
