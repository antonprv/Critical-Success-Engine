// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * The designer's own buttons are plain <button class="win-button"> elements, while the UI kits style a hover and a press
 * by the classes win-button--hovered and win-button--pressed (which the UI's ButtonController sets, as in the project
 * browser). This sets them for any win-button the pointer is over, so the buttons react in every kit.
 */
export function InstallButtonHover(root: Document = document): () => void {
	const Button = (event: Event): HTMLElement | null => {
		const target = event.target;
		if (!(target instanceof Element)) return null;
		const button = target.closest(".win-button");
		return button instanceof HTMLElement && !(button as HTMLButtonElement).disabled ? button : null;
	};
	const Leave = (event: Event): void => {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const button = target.closest(".win-button");
		if (!button) return;
		const to = (event as PointerEvent).relatedTarget;
		if (to instanceof Node && button.contains(to)) return;
		button.classList.remove("win-button--hovered", "win-button--pressed");
	};
	const On = (cls: string): ((event: Event) => void) => (event) => { Button(event)?.classList.add(cls); };
	const handlers: Array<[string, (event: Event) => void]> = [
		["pointerover", On("win-button--hovered")],
		["pointerout", Leave],
		["pointerdown", On("win-button--pressed")],
		["pointerup", (event) => { Button(event)?.classList.remove("win-button--pressed"); }],
		["pointercancel", Leave],
	];
	for (const [name, handler] of handlers) root.addEventListener(name, handler, true);
	return () => { for (const [name, handler] of handlers) root.removeEventListener(name, handler, true); };
}
