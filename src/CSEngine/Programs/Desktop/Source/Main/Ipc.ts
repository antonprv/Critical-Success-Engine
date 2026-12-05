// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IpcMain, IpcMainInvokeEvent, WebContents } from "electron";
import type { FProjectTheme } from "../../../../Core/Source/Engine/Projects/ProjectDescriptor.ts";
import type { CSDesignerService, FDocumentToSave } from "./DesignerService";
import type { CSProjectsService } from "./ProjectsService";
import type { CSSolutionService } from "./SolutionService";
import type { FBuildConfiguration, FBuildPlatform, CSProjectRunner, FRunMode } from "./ProjectRunner";

/** A call's answer over IPC: the value, or the error's message (so the page reads the message, not Electron's wrapping). */
export type TIpcResult<T> = { ok: true; value: T; } | { ok: false; error: string; };

/** What only the app's windows can do: the system's folder dialog, opening the UI Designer. */
export interface IDesktopShell {
	PickFolder(): Promise<string | null>;
	PickProjectFile(): Promise<string | null>;
	OpenInDesigner(file: string): Promise<void>;
	OpenInEditor(file: string): Promise<void>;
}

export const ProjectChannels = {
	List: "projects:list",
	Templates: "projects:templates",
	NameProblem: "projects:name-problem",
	DefaultLocation: "projects:default-location",
	PickFolder: "projects:pick-folder",
	Create: "projects:create",
	Remove: "projects:remove",
	PickProjectFile: "projects:pick-project-file",
	Register: "projects:register",
	OpenInDesigner: "projects:open-in-designer",
	OpenInEditor: "projects:open-in-editor",
	RunModes: "projects:run-modes",
	Run: "projects:run",
	PrepareGamePreview: "projects:prepare-game-preview",
	BeginGamePreviewLog: "projects:begin-game-preview-log",
	EndGamePreviewLog: "projects:end-game-preview-log",
	ReadGameCompileStatus: "projects:read-game-compile-status",
	ReadGameScriptCatalog: "projects:read-game-script-catalog",
	ReadGameModuleReadiness: "projects:read-game-module-readiness",
	RetryGameModulePreparation: "projects:retry-game-module-preparation",
	ReadProjectLogs: "projects:read-project-logs",
	Build: "projects:build",
} as const;

async function Answer<T>(work: () => T | Promise<T>): Promise<TIpcResult<T>> {
	try {
		return { ok: true, value: await work() };
	} catch (error) {
		return { ok: false, error: (error as Error).message };
	}
}

export const LightingBakeChannels = {
	Read: "editor:read-lighting-bake-mode",
	Write: "editor:write-lighting-bake-mode",
} as const;

export function RegisterLightingBakeIpc(
	ipc: Pick<IpcMain, "handle">,
	preference: import("./LightingBakePreference").LightingBakePreference,
): void {
	ipc.handle(LightingBakeChannels.Read, () => Answer(() => preference.Read()));
	ipc.handle(LightingBakeChannels.Write, (_event, continuous: boolean) => Answer(() => preference.Write(continuous)));
}

export const DesignerChannels = {
	Components: "designer:components",
	Open: "designer:open",
	Read: "designer:read",
	IdProblem: "designer:id-problem",
	Save: "designer:save",
	CodeFiles: "designer:code-files",
	CodeRead: "designer:code-read",
	CodeWrite: "designer:code-write",
	SetTheme: "designer:set-theme",
	Folders: "designer:folders",
	MakeFolder: "designer:make-folder",
	MoveDocument: "designer:move-document",
} as const;

/** The UI designer's calls on a project, answered by the main process. */
export function RegisterDesignerIpc(ipc: Pick<IpcMain, "handle">, service: CSDesignerService): void {
	ipc.handle(DesignerChannels.Components, (_event, file: string) => Answer(() => service.Components(file)));
	ipc.handle(DesignerChannels.Open, (_event, file: string) => Answer(() => service.Open(file)));
	ipc.handle(DesignerChannels.Read, (_event, file: string, id: string) => Answer(() => service.Read(file, id)));
	ipc.handle(DesignerChannels.IdProblem, (_event, file: string, id: string) => Answer(() => service.IdProblem(file, id)));
	ipc.handle(DesignerChannels.Save, (_event, file: string, document: FDocumentToSave) => Answer(() => service.Save(file, document)));
	ipc.handle(DesignerChannels.CodeFiles, (_event, file: string) => Answer(() => service.CodeFiles(file)));
	ipc.handle(DesignerChannels.CodeRead, (_event, file: string, path: string) => Answer(() => service.ReadCode(file, path)));
	ipc.handle(DesignerChannels.CodeWrite, (_event, file: string, path: string, text: string) => Answer(() => service.WriteCode(file, path, text)));
	ipc.handle(DesignerChannels.SetTheme, (_event, file: string, theme: FProjectTheme) => Answer(() => service.SetTheme(file, theme)));
	ipc.handle(DesignerChannels.Folders, (_event, file: string) => Answer(() => service.Folders(file)));
	ipc.handle(DesignerChannels.MakeFolder, (_event, file: string, folder: string) => Answer(() => service.MakeFolder(file, folder)));
	ipc.handle(DesignerChannels.MoveDocument, (_event, file: string, id: string, folder: string) => Answer(() => service.MoveDocument(file, id, folder)));
}

/** The project browser's calls, answered by the main process. */
export function RegisterProjectIpc(
	ipc: Pick<IpcMain, "handle">, service: CSProjectsService, shell: IDesktopShell,
	runner?: CSProjectRunner, canReadProjectStatus?: (event: IpcMainInvokeEvent, file: string) => boolean,
): void {
	ipc.handle(ProjectChannels.List, () => Answer(() => service.List()));
	ipc.handle(ProjectChannels.Templates, () => Answer(() => service.Templates()));
	ipc.handle(ProjectChannels.NameProblem, (_event, name: string) => Answer(() => service.NameProblem(name)));
	ipc.handle(ProjectChannels.DefaultLocation, () => Answer(() => service.DefaultLocation()));
	ipc.handle(ProjectChannels.PickFolder, () => Answer(() => shell.PickFolder()));
	ipc.handle(ProjectChannels.Create, (_event, options: { Template: string; Name: string; Location: string; }) => Answer(() => service.Create(options)));
	ipc.handle(ProjectChannels.Remove, (_event, file: string) => Answer(() => service.Remove(file)));
	ipc.handle(ProjectChannels.PickProjectFile, () => Answer(() => shell.PickProjectFile()));
	ipc.handle(ProjectChannels.Register, (_event, file: string) => Answer(() => service.Register(file)));
	ipc.handle(ProjectChannels.OpenInDesigner, (_event, file: string) => Answer(() => shell.OpenInDesigner(file)));
	ipc.handle(ProjectChannels.OpenInEditor, (_event, file: string) => Answer(() => shell.OpenInEditor(file)));
	const Runner = (): CSProjectRunner => { if (!runner) throw new Error("Running and building projects is not available here"); return runner; };
	ipc.handle(ProjectChannels.RunModes, (_event, file: string) => Answer(() => Runner().Availability(file)));
	ipc.handle(ProjectChannels.Run, (_event, file: string, mode: FRunMode) => Answer(() => Runner().Run(file, mode)));
	ipc.handle(ProjectChannels.PrepareGamePreview, (event, file: string) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) {
			throw new Error("Not the project's editor.");
		}
		return Runner().PrepareGamePreview(file);
	}));
	const logWindows = new WeakSet<WebContents>();
	ipc.handle(ProjectChannels.BeginGamePreviewLog, (event, file: string) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) throw new Error("Not the project's editor.");
		const window = event.sender;
		const id = window.id;
		if (!logWindows.has(window)) {
			logWindows.add(window);
			const revoke = () => runner?.CloseGamePreviewLogWindow(id);
			window.once("destroyed", revoke);
			window.on("render-process-gone", revoke);
			window.on("did-navigate", revoke);
		}
		return Runner().BeginGamePreviewLog(file, id);
	}));
	ipc.handle(ProjectChannels.EndGamePreviewLog, (event, file: string) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) throw new Error("Not the project's editor.");
		return Runner().EndGamePreviewLog(file, event.sender.id);
	}));
	ipc.handle(ProjectChannels.ReadGameCompileStatus, (event, file: string) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) throw new Error("Not the project's editor.");
		return Runner().ReadGameCompileStatus(file);
	}));
	ipc.handle(ProjectChannels.ReadGameScriptCatalog, (event, file: string) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) throw new Error("Not the project's editor.");
		return Runner().ReadGameScriptCatalog(file);
	}));
	ipc.handle(ProjectChannels.ReadGameModuleReadiness, (event, file: string) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) throw new Error("Not the project's editor.");
		return Runner().ReadGameModuleReadiness(file);
	}));
	ipc.handle(ProjectChannels.RetryGameModulePreparation, (event, file: string) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) throw new Error("Not the project's editor.");
		return Runner().RetryGameModulePreparation(file);
	}));
	ipc.handle(ProjectChannels.ReadProjectLogs, (event, file: string, after: unknown) => Answer(() => {
		if (typeof file !== "string" || !canReadProjectStatus?.(event, file)) throw new Error("Not the project's editor.");
		if (after !== undefined && (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0)) {
			throw new Error("The project log response is invalid.");
		}
		return Runner().ReadProjectLogs(file, typeof after === "number" ? after : 0);
	}));
	ipc.handle(ProjectChannels.Build, (_event, file: string, platform: FBuildPlatform, configuration: FBuildConfiguration) => Answer(() => Runner().Build(file, platform, configuration)));
}

export const SolutionChannels = {
	List: "solution:list",
	CreateFolder: "solution:create-folder",
	Move: "solution:move",
	Copy: "solution:copy",
	Delete: "solution:delete",
	ReadText: "solution:read-text",
	WriteText: "solution:write-text",
	Watch: "solution:watch",
	Unwatch: "solution:unwatch",
	/** Main → page: a watched project's folder changed (with the watch's id). */
	Changed: "solution:changed",
} as const;

/** The page a call came from: where changes are sent, and how it tells it is gone. */
export interface IIpcSender {
	send(channel: string, ...args: unknown[]): void;
	isDestroyed(): boolean;
	once(event: "destroyed", listener: () => void): unknown;
}

/** Solution Explorer's file calls on a project (S6-20), answered by the main process. */
export function RegisterSolutionIpc(ipc: Pick<IpcMain, "handle">, service: CSSolutionService): void {
	ipc.handle(SolutionChannels.List, (_event, project: string) => Answer(() => service.List(project)));
	ipc.handle(SolutionChannels.CreateFolder, (_event, project: string, path: string) => Answer(() => service.CreateFolder(project, path)));
	ipc.handle(SolutionChannels.Move, (_event, project: string, from: string, to: string) => Answer(() => service.Move(project, from, to)));
	ipc.handle(SolutionChannels.Copy, (_event, project: string, from: string, to: string) => Answer(() => service.Copy(project, from, to)));
	ipc.handle(SolutionChannels.Delete, (_event, project: string, path: string) => Answer(() => service.Delete(project, path)));
	ipc.handle(SolutionChannels.ReadText, (_event, project: string, path: string) => Answer(() => service.ReadText(project, path)));
	ipc.handle(SolutionChannels.WriteText, (_event, project: string, path: string, text: string) => Answer(() => service.WriteText(project, path, text)));
	ipc.handle(SolutionChannels.Watch, (event, project: string) => Answer(() => {
		const sender = event.sender as unknown as IIpcSender;
		const id = service.Watch(project, () => {
			if (!sender.isDestroyed()) sender.send(SolutionChannels.Changed, id);
		});
		// A page closed without stopping: its watch goes with it.
		sender.once("destroyed", () => service.Unwatch(id));
		return id;
	}));
	ipc.handle(SolutionChannels.Unwatch, (_event, id: number) => Answer(() => service.Unwatch(id)));
}

/** @deprecated Use TIpcResult. */
export type { TIpcResult as IpcResult };

/** @deprecated Use IDesktopShell. */
export type { IDesktopShell as DesktopShell };

/** @deprecated Use IIpcSender. */
export type { IIpcSender as IpcSender };
