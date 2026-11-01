// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it } from "vitest";
import { InstallButtonHover } from "../Source/ButtonHover";

afterEach(() => { document.body.innerHTML = ""; });

describe("the designer's own buttons", () => {
	it("takes the hover and the press of whatever is under the pointer, and lets go of both", () => {
		const off = InstallButtonHover();
		const button = document.createElement("button");
		button.className = "win-button";
		const child = document.createElement("span");
		const text = document.createTextNode("Ok");
		child.append(text);
		button.append(child);
		const disabled = document.createElement("button");
		disabled.className = "win-button";
		disabled.disabled = true;
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("class", "win-button");
		document.body.append(button, disabled, svg);

		const fire = (target: EventTarget, name: string, related: EventTarget | null = null): void => {
			target.dispatchEvent(new PointerEvent(name, { bubbles: true, relatedTarget: related }));
		};
		fire(child, "pointerover");
		expect(button.classList.contains("win-button--hovered")).toBe(true);
		fire(text, "pointerover");
		fire(button, "pointerdown");
		expect(button.classList.contains("win-button--pressed")).toBe(true);
		fire(button, "pointerup");
		expect(button.classList.contains("win-button--pressed")).toBe(false);
		fire(button, "pointerout", child);
		expect(button.classList.contains("win-button--hovered")).toBe(true);
		fire(text, "pointerout", null);
		fire(button, "pointerout", document.body);
		expect(button.classList.contains("win-button--hovered")).toBe(false);
		fire(child, "pointerover");
		fire(button, "pointerout");
		expect(button.classList.contains("win-button--hovered")).toBe(false);
		fire(child, "pointerover");
		fire(button, "pointercancel");
		expect(button.classList.contains("win-button--hovered")).toBe(false);
		fire(disabled, "pointerover");
		fire(disabled, "pointerdown");
		expect(disabled.className).toBe("win-button");
		fire(svg, "pointerover");
		fire(document.body, "pointerover");
		fire(document.body, "pointerout");
		fire(document.body, "pointerup");
		fire(document.body, "pointercancel");

		off();
		fire(child, "pointerover");
		expect(button.classList.contains("win-button--hovered")).toBe(false);
	});
});
