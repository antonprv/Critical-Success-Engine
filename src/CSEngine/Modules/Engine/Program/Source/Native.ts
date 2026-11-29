// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IProjectFilesApi } from "@cse/solution";

/**
 * What a program's window may ask of its main process (the preload puts it on window.cseProgram): the command line,
 * the system's open and save dialogs, the files they picked, the window's title, quitting. A page never gets the file
 * system itself: only the files the user picked in a dialog (or that the program was started with) can be read and
 * written. Only in internal development and tests without Electron does CSBrowserNative stand in.
 */

export interface FFileFilter {
	Name: string;
	/** Without the dot: ["cstables"]. */
	Extensions: string[];
}

export interface FOpenOptions {
	Title?: string;
	Filters?: FFileFilter[];
	Multiple?: boolean;
	/** A folder instead of files. */
	Folder?: boolean;
}

export interface FSaveOptions {
	Title?: string;
	Filters?: FFileFilter[];
	/** The name (or path) the dialog starts with. */
	DefaultPath?: string;
}

export interface IProgramNative {
	/** The command line after the program itself (flags included). */
	Args(): Promise<string[]>;
	/** The files given on the command line, a double-clicked file included (absolute paths). */
	StartFiles(): Promise<string[]>;
	/** Files picked in the system's dialog (empty: cancelled). */
	OpenDialog(options?: FOpenOptions): Promise<string[]>;
	/** Where to save, picked in the system's dialog (null: cancelled). */
	SaveDialog(options?: FSaveOptions): Promise<string | null>;
	/** Reads a file the user picked (or the program was started with). */
	ReadText(path: string): Promise<string>;
	/** Reads a binary file the user picked (or the program was started with): a release build's .csetrace. */
	ReadBytes(path: string): Promise<Uint8Array>;
	/** Writes a file the user picked to save to (atomically: a crash leaves the old one whole). */
	WriteText(path: string, text: string): Promise<void>;
	SetTitle(title: string): Promise<void>;
	/** Sets the native surface behind the themed frame (a browser ignores it). */
	SetChrome?(colors: { Color: string; Symbol: string; }): Promise<void>;
	/**
	 * The project a file belongs to: the nearest folder above it holding a .cseproject (null: none). The folder is then
	 * granted, as one picked in a dialog is.
	 */
	ProjectOf(file: string): Promise<string | null>;
	/**
	 * The granted folders' files (a folder picked with OpenDialog({ Folder: true }), a ProjectOf folder), by the folder
	 * and paths inside it: what Solution Explorer's model works on (CSBridgeFileSystem).
	 */
	Files: IProjectFilesApi;
	/** Files handed over by a second launch (a file double-clicked while the program runs); returns the way to stop. */
	OnOpenFiles(listener: (files: string[]) => void): () => void;
	Quit(code?: number): Promise<void>;
}

declare global {
	interface Window { cseProgram?: IProgramNative; }
}

/**
 * The browser's stand-in: no command line, dialogs that pick nothing, files kept in memory by name, the tab's title,
 * a close of the tab. Internal dev/test adapter, not a supported browser authoring application.
 */
export class CSBrowserNative implements IProgramNative {
	private readonly _files = new Map<string, string>();

	public constructor(private readonly _window: Pick<Window, "close"> & { document: { title: string; }; } = window) {}

	public async Args(): Promise<string[]> { return []; }
	public async StartFiles(): Promise<string[]> { return []; }
	public async OpenDialog(): Promise<string[]> { return []; }
	public async SaveDialog(): Promise<string | null> { return null; }

	public async ReadText(path: string): Promise<string> {
		const text = this._files.get(path);
		if (text === undefined) throw new Error(`There is no ${path} in this browser`);
		return text;
	}

	public async ReadBytes(path: string): Promise<Uint8Array> {
		return new TextEncoder().encode(await this.ReadText(path));
	}

	public async WriteText(path: string, text: string): Promise<void> {
		this._files.set(path, text);
	}

	public async SetChrome(): Promise<void> { /* a browser tab has no title bar of its own */ }

	public async SetTitle(title: string): Promise<void> {
		this._window.document.title = title;
	}

	public OnOpenFiles(): () => void {
		return () => undefined;
	}

	public async ProjectOf(): Promise<string | null> { return null; }

	/** No folders in a browser: every call says so. */
	public readonly Files: IProjectFilesApi = BrowserFolders;

	public async Quit(): Promise<void> {
		this._window.close();
	}
}

const NoFolders = async (): Promise<never> => {
	throw new Error("A browser has no folders: open the program in its desktop window");
};

const BrowserFolders: IProjectFilesApi = {
	List: NoFolders, CreateFolder: NoFolders, Move: NoFolders, Copy: NoFolders, Delete: NoFolders, ReadText: NoFolders, WriteText: NoFolders,
	Watch: () => () => undefined,
};

/** Production requires Electron preload. Browser stand-ins are internal dev/test only. */
export function NativeOf(target: Pick<Window, "cseProgram"> = window): IProgramNative {
	if (target.cseProgram) return target.cseProgram;
	if (import.meta.env.DEV) return new CSBrowserNative();
	throw new Error("This program requires its desktop Electron host.");
}

/** @deprecated Use IProgramNative. */
export type { IProgramNative as ProgramNative };

/** @deprecated Use FFileFilter. */
export type { FFileFilter as FileFilter };

/** @deprecated Use FOpenOptions. */
export type { FOpenOptions as OpenOptions };

/** @deprecated Use FSaveOptions. */
export type { FSaveOptions as SaveOptions };

/** @deprecated Use CSBrowserNative. */
export { CSBrowserNative as BrowserNative };
