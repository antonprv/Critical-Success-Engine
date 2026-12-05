// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** The editor page drains its game log, then answers on this channel. */
export const EditorLogDrainRequest = "editor:drain-log";

/** `request` matches the close that is waiting. `ok` is the drain result. */
export const EditorLogDrainResult = "editor:drain-log-result";

export interface IEditorCloseWindow {
	on(event: "close", listener: (event: { preventDefault(): void; }) => void): void;
	close(): void;
	webContents: {
		send(channel: string, request: number): void;
		isCrashed(): boolean;
	};
}

export interface IEditorCloseIpc {
	on(
		channel: string,
		listener: (event: { sender: unknown; }, request: number, ok: boolean) => void,
	): void;
}

const EditorLogDrainWaitMs = 3000;

/** Keeps the editor window up until its page drains the game log, or the wait ends. */
export function HoldEditorCloseForLogDrain(
	window: IEditorCloseWindow,
	ipc: IEditorCloseIpc,
): void {
	let allowed = false;
	let request = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const finish = (): void => {
		if (timer === undefined) return;
		clearTimeout(timer);
		timer = undefined;
		allowed = true;
		window.close();
	};
	ipc.on(EditorLogDrainResult, (event, id) => {
		if (event.sender !== window.webContents || id !== request) return;
		finish();
	});
	window.on("close", (event) => {
		if (allowed || window.webContents.isCrashed()) return;
		event.preventDefault();
		if (timer !== undefined) return;
		timer = setTimeout(finish, EditorLogDrainWaitMs);
		window.webContents.send(EditorLogDrainRequest, ++request);
	});
}
