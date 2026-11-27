// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CompileProjectComponents, type ComponentBundle } from "../../../../Core/BuildTools/ProjectComponents";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ParseProject, SerializeProject, type FProjectTheme } from "../../../../Core/Source/Engine/Projects/ProjectDescriptor.ts";
import { ParseUiManifest, SerializeUiManifest, UpsertManifestEntry, type UiManifest, type UiManifestEntry } from "../../../../Modules/Engine/UI/Source/Documents/UiManifest.ts";

/** A project as the UI designer sees it: its name and the UI documents its manifest lists. */
export interface FDesignerProject {
	Name: string;
	File: string;
	Documents: UiManifestEntry[];
	/** Folders under the UI folder, so an empty one still shows in the document tree. */
	Folders: string[];
	/** The theme the game draws its documents in (none: the engine's). */
	Theme?: FProjectTheme;
}

/** A document to save: its layout file, and the UiScript class generated from its node graph (when it has one). */
export interface FDocumentToSave {
	Id: string;
	Layout: string;
	Script?: { ClassName: string; Text: string; };
}

const Identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FolderSegment = /^[A-Za-z0-9][A-Za-z0-9 _.-]*$/;

/** A folder under the UI folder: no empty name, no `.` or `..`, one segment at a time. */
function FolderParts(folder: string): string[] {
	const parts = folder.split(/[\\/]+/).filter((part) => part.length > 0);
	if (parts.length === 0 || parts.some((part) => part === "." || part === ".." || !FolderSegment.test(part))) throw new Error(`"${folder}" is not a folder name`);
	return parts;
}

/** The layout as it is kept on disk (indented), after checking it is one. */
function Readable(text: string): string {
	let layout: unknown;
	try {
		layout = JSON.parse(text);
	} catch {
		throw new Error("Not a layout: not JSON");
	}
	const root = (layout as { Root?: unknown; } | null)?.Root;
	if (typeof layout !== "object" || Array.isArray(layout) || typeof root !== "object" || root === null) throw new Error("Not a layout: it has no Root");
	return `${JSON.stringify(layout, null, 2)}\n`;
}

/**
 * The UI designer's work on a project's files, in the main process: reading the project's UI manifest and documents,
 * and saving a document into the project (its .ui.json next to the manifest, the generated script in Source/UI) with
 * its manifest entry. Nothing is read or written outside the project's folder.
 */
export class CSDesignerService {
	public Components(projectFile: string): ComponentBundle {
		this.ProjectInternal(projectFile);
		return CompileProjectComponents(dirname(projectFile));
	}

	public Open(projectFile: string): FDesignerProject {
		const { project } = this.ProjectInternal(projectFile);
		const theme = project.Ui.Theme;
		return { Name: project.Name, File: projectFile, Documents: this.ManifestInternal(projectFile).manifest.Documents, Folders: this.Folders(projectFile), ...(theme ? { Theme: theme } : {}) };
	}

	/** Makes `theme` the one the game draws its documents in (Ui.Theme of the .cseproject); one that isn't a theme is refused. */
	public SetTheme(projectFile: string, theme: FProjectTheme): void {
		const { project } = this.ProjectInternal(projectFile);
		const text = SerializeProject({ ...project, Ui: { ...project.Ui, Theme: theme } });
		ParseProject(text); // checks it before anything is written
		this.WriteInternal(projectFile, projectFile, text);
	}

	public Read(projectFile: string, id: string): string {
		const { manifest, folder } = this.ManifestInternal(projectFile);
		const entry = manifest.Documents.find((d) => d.Id === id);
		if (!entry) throw new Error(`The project has no UI document "${id}"`);
		return readFileSync(this.InsideInternal(projectFile, join(folder, entry.Path)), "utf8");
	}

	/** Why a new document can't have this Id (null: it can). */
	public IdProblem(projectFile: string, id: string): string | null {
		if (!Identifier.test(id)) return `"${id}" must start with a letter and hold only letters, digits and _`;
		return this.ManifestInternal(projectFile).manifest.Documents.some((d) => d.Id === id) ? `There is a document called "${id}" already` : null;
	}

	/**
	 * Saves the document (a new one gets <Id>.ui.json next to the manifest, kept readable) and lists it in the manifest;
	 * returns the manifest's documents. A layout that isn't one is refused before anything is written.
	 */
	public Save(projectFile: string, document: FDocumentToSave): UiManifestEntry[] {
		const layout = Readable(document.Layout);
		const { manifest, file, folder } = this.ManifestInternal(projectFile);
		const existing = manifest.Documents.find((d) => d.Id === document.Id);
		if (!existing) {
			const problem = this.IdProblem(projectFile, document.Id);
			if (problem) throw new Error(problem);
		}
		const entry: UiManifestEntry = existing ?? { Id: document.Id, Path: `${document.Id}.ui.json`, Script: "" };
		this.WriteInternal(projectFile, join(folder, entry.Path), layout);
		if (document.Script) {
			if (!Identifier.test(document.Script.ClassName)) throw new Error(`"${document.Script.ClassName}" is not a class name`);
			this.WriteInternal(projectFile, join(dirname(projectFile), "Source", "UI", `${document.Script.ClassName}.ts`), document.Script.Text);
		}
		const saved = UpsertManifestEntry(manifest, entry);
		this.WriteInternal(projectFile, file, SerializeUiManifest(saved));
		return saved.Documents;
	}

	/** Every folder under the UI folder, relative to it (`Menus/Dialogs`). */
	public Folders(projectFile: string): string[] {
		const { folder } = this.ManifestInternal(projectFile);
		if (!existsSync(folder)) return [];
		const found: string[] = [];
		const walk = (dir: string, prefix: string): void => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
				found.push(rel);
				walk(join(dir, entry.name), rel);
			}
		};
		walk(folder, "");
		return found.sort();
	}

	/** Creates a real folder under the project's UI folder and returns every folder there. */
	public MakeFolder(projectFile: string, folder: string): string[] {
		const { folder: ui } = this.ManifestInternal(projectFile);
		mkdirSync(this.InsideInternal(projectFile, join(ui, ...FolderParts(folder))), { recursive: true });
		return this.Folders(projectFile);
	}

	/** Moves a document into a folder (`""` is the UI folder itself) and updates its manifest path. */
	public MoveDocument(projectFile: string, id: string, folder: string): UiManifestEntry[] {
		const { manifest, file, folder: ui } = this.ManifestInternal(projectFile);
		const entry = manifest.Documents.find((d) => d.Id === id);
		if (!entry) throw new Error(`The project has no UI document "${id}"`);
		const name = entry.Path.split(/[\\/]/).pop()!;
		const next = folder === "" ? name : `${FolderParts(folder).join("/")}/${name}`;
		const current = entry.Path.split(/[\\/]/).join("/");
		if (next !== current) {
			const from = this.InsideInternal(projectFile, join(ui, entry.Path));
			const to = this.InsideInternal(projectFile, join(ui, ...next.split("/")));
			mkdirSync(dirname(to), { recursive: true });
			renameSync(from, to);
		}
		const saved = UpsertManifestEntry(manifest, { ...entry, Path: next });
		this.WriteInternal(projectFile, file, SerializeUiManifest(saved));
		return saved.Documents;
	}

	//#region the project's code (the code editor)

	/** Source files and editable project components, as paths from the project's folder. */
	public CodeFiles(projectFile: string): string[] {
		return ["Source", "UIComponents"].flatMap((folder) => {
			const source = join(dirname(projectFile), folder);
			if (!existsSync(source)) return [];
			return readdirSync(source, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && (folder === "Source" || /\.(vue|ts|js|css|json)$/.test(entry.name)))
				.map((entry) => relative(dirname(projectFile), join(entry.parentPath, entry.name)).split(sep).join("/"));
		}).sort();
	}

	public ReadCode(projectFile: string, path: string): string {
		const file = this.InSourceInternal(projectFile, path);
		if (!existsSync(file)) throw new Error(`There is no ${path}`);
		return readFileSync(file, "utf8");
	}

	public WriteCode(projectFile: string, path: string, text: string): void {
		this.WriteInternal(projectFile, this.InSourceInternal(projectFile, path), text);
	}

	/** The path, if it is inside Source or UIComponents. */
	private InSourceInternal(projectFile: string, path: string): string {
		const target = resolve(dirname(projectFile), path);
		const inside = ["Source", "UIComponents"].some((folder) => {
			const way = relative(resolve(dirname(projectFile), folder), target);
			return way !== "" && way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
		});
		if (!inside) throw new Error(`${path} is not in the project's Source folder or UIComponents folder`);
		return target;
	}

	//#endregion

	private ProjectInternal(projectFile: string) {
		return { project: ParseProject(readFileSync(projectFile, "utf8")) };
	}

	/** The project's UI manifest (none yet: an empty one, written on the first save). */
	private ManifestInternal(projectFile: string): { manifest: UiManifest; file: string; folder: string; } {
		const { project } = this.ProjectInternal(projectFile);
		const file = this.InsideInternal(projectFile, join(dirname(projectFile), project.Ui.Manifest));
		const manifest = existsSync(file) ? ParseUiManifest(readFileSync(file, "utf8")) : { FileVersion: 1, Documents: [] };
		return { manifest, file, folder: dirname(file) };
	}

	private WriteInternal(projectFile: string, path: string, text: string): void {
		const target = this.InsideInternal(projectFile, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, text);
	}

	/** The path, if it stays inside the project's folder. */
	private InsideInternal(projectFile: string, path: string): string {
		const target = resolve(path);
		const way = relative(resolve(dirname(projectFile)), target);
		// Up and out of the folder, or on another drive (Windows): not the project's.
		if (way === ".." || way.startsWith(`..${sep}`) || isAbsolute(way)) throw new Error(`${path} is outside the project`);
		return target;
	}
}

/** @deprecated Use CSDesignerService. */
export { CSDesignerService as DesignerService };

/** @deprecated Use FDocumentToSave. */
export type { FDocumentToSave as DocumentToSave };

/** @deprecated Use FDesignerProject. */
export type { FDesignerProject as DesignerProject };
