// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

interface IEditorHostCapabilities {
	cse?: {
		projects?: { List?: unknown; };
		designer?: { Open?: unknown; };
	};
	cseWindow?: { Command?: unknown; };
}

/** Product entry guard, not a security boundary for the internal localhost middleware. */
export function RequireEditorHost(target: IEditorHostCapabilities, browserTest: boolean): void {
	if (browserTest) return;
	if (typeof target.cse?.projects?.List === "function"
		&& typeof target.cse?.designer?.Open === "function"
		&& typeof target.cseWindow?.Command === "function") return;
	throw new Error("Editor requires its desktop Electron host.");
}
