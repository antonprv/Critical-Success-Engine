// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** The IPC channels between a program's page (its preload) and its main process. */
export const ProgramChannels = {
	Args: "program:args",
	StartFiles: "program:start-files",
	OpenDialog: "program:open-dialog",
	SaveDialog: "program:save-dialog",
	ReadText: "program:read-text",
	ReadBytes: "program:read-bytes",
	WriteText: "program:write-text",
	SetTitle: "program:set-title",
	SetChrome: "program:set-chrome",
	Quit: "program:quit",
	ProjectOf: "program:project-of",
	FilesList: "program:files-list",
	FilesCreateFolder: "program:files-create-folder",
	FilesMove: "program:files-move",
	FilesCopy: "program:files-copy",
	FilesDelete: "program:files-delete",
	FilesRead: "program:files-read",
	FilesWrite: "program:files-write",
	FilesWatch: "program:files-watch",
	FilesUnwatch: "program:files-unwatch",
	/** Main → page: a watched folder changed (with the watch's id). */
	FilesChanged: "program:files-changed",
	/** Main → page: files a second launch handed over. */
	OpenFiles: "program:open-files",
} as const;

/** A call's answer: its value, or the error's message (the page reads the message, not Electron's wrapping). */
export type TIpcAnswer<T> = { ok: true; value: T; } | { ok: false; error: string; };

/** @deprecated Use TIpcAnswer. */
export type { TIpcAnswer as IpcAnswer };
