// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ICodeHost } from "./Code/CodeSession";
import { reactive } from "vue";
import type { FComponentBundle, FToolTheme, UiManifestEntry } from "@cse/ui";
import type { CSDesignerController } from "./DesignerController";
import type { IPlayerHostApi } from "./UiPlayer";
import { GenerateGraphScript, GraphClassName } from "./GraphCodegen";

export interface FDesignerProject { Name: string; File: string; Documents: UiManifestEntry[]; /** Folders under the UI folder (an empty one still appears in the tree). */ Folders?: string[]; /** What the game draws its documents in (none: the engine's). */ Theme?: FToolTheme; }

/** What the designer asks of the desktop app about a project (its main process keeps the files). */
export interface IDesignerApi extends Partial<IPlayerHostApi> {
	Components?(file: string): Promise<FComponentBundle>;
	Open(file: string): Promise<FDesignerProject>;
	Read(file: string, id: string): Promise<string>;
	IdProblem(file: string, id: string): Promise<string | null>;
	Save(file: string, document: { Id: string; Layout: string; Script?: { ClassName: string; Text: string; }; }): Promise<UiManifestEntry[]>;
	/** The project's code (its Source folder), for the code editor. */
	CodeFiles(file: string): Promise<string[]>;
	ReadCode(file: string, path: string): Promise<string>;
	WriteCode(file: string, path: string, text: string): Promise<void>;
	/** Writes the theme the game draws its documents in into the project (its .cseproject). */
	SetTheme(file: string, theme: FToolTheme): Promise<void>;
	/** Creates a real folder under the project's UI folder. The browser designer has no files, so this is optional. */
	MakeFolder?(file: string, folder: string): Promise<string[]>;
	/** Moves a document into that folder (`""` puts it back beside the manifest). */
	MoveDocument?(file: string, id: string, folder: string): Promise<UiManifestEntry[]>;
}

/** The projects the tools know (the project browser's list), for choosing one. */
export interface IKnownProjects {
	List(): Promise<{ Name: string; File: string; Exists: boolean; Template: string; Genre: string; }[]>;
}

/** The desktop app's preload puts its APIs here. */
declare global {
	interface Window { cse?: { designer?: IDesignerApi; projects?: IKnownProjects; }; }
}

/**
 * The designer on a project (the desktop app): the project's UI documents (its UI manifest) - open one, save it back,
 * add one. Saving writes the layout into the project and, when it has node scripting, the class generated from it.
 */
export class CSProjectSession {
	public readonly State = reactive({ Name: "", File: "", Documents: [] as UiManifestEntry[], Folders: [] as string[], Current: null as string | null, Theme: null as FToolTheme | null });

	private constructor(private readonly _api: IDesignerApi) {}

	/** Opens the project on its first document (none yet: a blank layout, saved once it has an Id). */
	public static async Start(api: IDesignerApi, file: string, designer: CSDesignerController, documentId?: string): Promise<CSProjectSession> {
		const session = new CSProjectSession(api);
		const project = await api.Open(file);
		Object.assign(session.State, { Name: project.Name, File: project.File, Documents: project.Documents, Folders: project.Folders ?? [], Theme: project.Theme ?? null });
		const first = documentId ? project.Documents.find((entry) => entry.Id === documentId) : project.Documents[0];
		if (first) {
			const problem = await session.OpenDocument(first.Id, designer);
			if (problem) throw new Error(problem);
		}
		return session;
	}

	/** The project's code (its Source folder) for the code editor, through the desktop app. */
	public Code(): ICodeHost {
		const file = this.State.File;
		return {
			Files: () => this._api.CodeFiles(file),
			Read: (path) => this._api.ReadCode(file, path),
			Write: (path, text) => this._api.WriteCode(file, path, text),
		};
	}

	/** Loads a document into the designer; returns null, or why it couldn't. */
	public async OpenDocument(id: string, designer: CSDesignerController): Promise<string | null> {
		try {
			const problem = designer.Import(await this._api.Read(this.State.File, id));
			if (problem === null) this.State.Current = id;
			return problem;
		} catch (error) {
			return (error as Error).message;
		}
	}

	/** Writes the open document into the project; returns what happened. */
	public async Save(designer: CSDesignerController): Promise<string> {
		if (this.State.Current === null) return "Name a new document first (Project panel).";
		const layout = designer.Layout;
		const script = (layout.Graph?.Nodes.length ?? 0) > 0 ? { ClassName: GraphClassName(layout), Text: GenerateGraphScript(layout) } : undefined;
		try {
			this.State.Documents = await this._api.Save(this.State.File, { Id: this.State.Current, Layout: designer.Export(), ...(script ? { Script: script } : {}) });
			return `Saved ${this.State.Current} to ${this.State.Name}`;
		} catch (error) {
			return (error as Error).message;
		}
	}

	/** Makes `theme` the one the game draws its documents in; returns what happened. */
	public async SetTheme(theme: FToolTheme): Promise<string> {
		try {
			await this._api.SetTheme(this.State.File, theme);
			this.State.Theme = theme;
			return `${this.State.Name} now uses this theme in the game`;
		} catch (error) {
			return (error as Error).message;
		}
	}

	/** Creates a folder on disk under the project's UI folder. */
	public async MakeFolder(name: string): Promise<string> {
		if (!this._api.MakeFolder) return "Folders are kept with the project in the desktop app.";
		try {
			this.State.Folders = await this._api.MakeFolder(this.State.File, name);
			return `Created ${name}`;
		} catch (error) {
			return (error as Error).message;
		}
	}

	/** Moves a document into a folder (`""` is the UI folder itself). */
	public async MoveDocument(id: string, folder: string): Promise<string> {
		if (!this._api.MoveDocument) return "Folders are kept with the project in the desktop app.";
		try {
			this.State.Documents = await this._api.MoveDocument(this.State.File, id, folder);
			return `Moved ${id}`;
		} catch (error) {
			return (error as Error).message;
		}
	}

	/** A new document: its Id checked, a blank layout of that name, saved into the project (so it is listed). */
	public async NewDocument(id: string, designer: CSDesignerController): Promise<string> {
		const problem = await this._api.IdProblem(this.State.File, id);
		if (problem) return problem;
		designer.New(id);
		this.State.Current = id;
		return this.Save(designer);
	}
}

/** @deprecated Use FDesignerProject. */
export type { FDesignerProject as DesignerProject };

/** @deprecated Use IDesignerApi. */
export type { IDesignerApi as DesignerApi };

/** @deprecated Use IKnownProjects. */
export type { IKnownProjects as KnownProjects };

/** @deprecated Use CSProjectSession. */
export { CSProjectSession as ProjectSession };
