// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// jsdom has no screen orientation and no ResizeObserver. Quasar reads both when a document mounts.
if (typeof screen !== "undefined" && !("orientation" in screen)) {
	Object.defineProperty(screen, "orientation", { configurable: true, value: { type: "landscape-primary", angle: 0, addEventListener: () => undefined, removeEventListener: () => undefined } });
}

if (typeof globalThis.ResizeObserver === "undefined") {
	globalThis.ResizeObserver = class {
		public observe(): void { /* jsdom lays nothing out */ }
		public unobserve(): void { /* nothing to stop */ }
		public disconnect(): void { /* nothing to stop */ }
	};
}
