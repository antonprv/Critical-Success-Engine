// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Normalize } from "./Paths";

/**
 * The .uisolution file: how a project's files are *shown*, never which files there are (that is the disk, and the
 * manifests the tools keep). It lies next to the project's .cseproject, is plain indented JSON (readable, diffs well)
 * and holds only visual things: the solution's visual projects and sub-projects, virtual folders, where items were
 * moved to in the solution view, hidden files, the expanded nodes and the chosen mode.
 *
 * Places in the solution view are written as references:
 * - `s` - the solution itself (its top level, as Visual Studio's solution items);
 * - `p:<id>` - a visual project;
 * - `v:<id>` - a virtual folder;
 * - `d:<path>` - a real folder (as shown inside the project bound to it).
 */

export const SolutionFileVersion = 1;
export const SolutionExtension = ".uisolution";

/** Folder View (the real files) or the Solution view (projects and virtual folders), as Visual Studio's two modes. */
export const enum ESolutionViewMode {
	Files = "Files",
	Solution = "Solution",
}

/** Where something sits in the solution view. */
export type FPlaceRef = "s" | `p:${string}` | `v:${string}` | `d:${string}`;

export interface FVisualProject {
	Id: string;
	Name: string;
	/** The real folder whose files it shows (a sub-project bound to a sub-folder); null: a purely visual one. */
	Folder: string | null;
	/** The project or virtual folder it sits under (`s`: right under the solution). */
	Parent: FPlaceRef;
}

export interface FVirtualFolder {
	Id: string;
	Name: string;
	Parent: FPlaceRef;
}

export interface FSolutionData {
	FileVersion: number;
	Mode: ESolutionViewMode;
	/** The first one is the project itself (bound to its whole folder); the others are added by the user. */
	Projects: FVisualProject[];
	VirtualFolders: FVirtualFolder[];
	/** Files and real folders the user moved in the solution view: path → where it is shown instead of its folder. */
	Placements: Record<string, FPlaceRef>;
	/** Paths hidden in the solution view. */
	Hidden: string[];
	/** Names hidden in the solution view wherever they are (the solution file, the project files). */
	HiddenPatterns: string[];
	/** Hidden things are shown anyway, greyed (Visual Studio's "Show All Files"). */
	ShowHidden: boolean;
	/** The expanded node ids of each mode. */
	Expanded: Record<ESolutionViewMode, string[]>;
}

/** The project itself, as the first visual project. */
export const MainProjectId = "main";

export const DefaultHiddenPatterns: readonly string[] = ["*.uisolution", "*.cseproject", "*.csproj", "*.esproj", "*.slnx", "*.sln"];

/** What a project with no .uisolution looks like: one project over the whole folder, so both modes show the same. */
export function DefaultSolution(projectName: string): FSolutionData {
	return {
		FileVersion: SolutionFileVersion,
		Mode: ESolutionViewMode.Solution,
		Projects: [{ Id: MainProjectId, Name: projectName, Folder: "", Parent: "s" }],
		VirtualFolders: [],
		Placements: {},
		Hidden: [],
		HiddenPatterns: [...DefaultHiddenPatterns],
		ShowHidden: false,
		Expanded: { [ESolutionViewMode.Files]: [], [ESolutionViewMode.Solution]: [`p:${MainProjectId}`] },
	};
}

class SolutionFileError extends Error {
	public constructor(reason: string) {
		super(`Not a .uisolution: ${reason}`);
	}
}

type Json = Record<string, unknown>;
const IsObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const Strings = (value: unknown, what: string): string[] => {
	if (value === undefined) return [];
	if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw new SolutionFileError(`${what} must be a list of strings`);
	return value;
};
const PlaceRefPattern = /^(s$|p:.|v:.|d:)/;

function ReadRef(value: unknown, what: string): FPlaceRef {
	if (typeof value !== "string" || !PlaceRefPattern.test(value)) throw new SolutionFileError(`${what} must be a place (s, p:, v: or d:)`);
	return (value.startsWith("d:") ? `d:${Normalize(value.slice(2))}` : value) as FPlaceRef;
}

function ReadId(raw: Json, what: string): string {
	const id = raw["Id"];
	if (typeof id !== "string" || id === "") throw new SolutionFileError(`${what} has no Id`);
	return id;
}

function ReadName(raw: Json, id: string): string {
	return typeof raw["Name"] === "string" ? raw["Name"] : id;
}

/**
 * Reads a .uisolution. Unknown fields are dropped, missing ones take the defaults, so an older or hand-edited file
 * still opens; what can't be meant (a project without an Id, a place that is no place) is an error.
 */
export function ParseSolution(text: string, projectName: string): FSolutionData {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new SolutionFileError("not JSON");
	}
	if (!IsObject(raw)) throw new SolutionFileError("not an object");
	const defaults = DefaultSolution(projectName);
	const projects = (Array.isArray(raw["Projects"]) ? raw["Projects"] : []).map((item: unknown, index): FVisualProject => {
		if (!IsObject(item)) throw new SolutionFileError(`project ${index} is not an object`);
		const id = ReadId(item, `project ${index}`);
		const folder = item["Folder"];
		return {
			Id: id,
			Name: ReadName(item, id),
			Folder: typeof folder === "string" ? Normalize(folder) : null,
			Parent: item["Parent"] === undefined || item["Parent"] === null ? "s" : ReadRef(item["Parent"], `the parent of project ${id}`),
		};
	});
	if (!projects.some((project) => project.Id === MainProjectId)) projects.unshift(defaults.Projects[0]!);
	const folders = (Array.isArray(raw["VirtualFolders"]) ? raw["VirtualFolders"] : []).map((item: unknown, index): FVirtualFolder => {
		if (!IsObject(item)) throw new SolutionFileError(`virtual folder ${index} is not an object`);
		const id = ReadId(item, `virtual folder ${index}`);
		return { Id: id, Name: ReadName(item, id), Parent: ReadRef(item["Parent"], `the parent of virtual folder ${id}`) };
	});
	const ids = new Set<string>();
	for (const id of [...projects.map((p) => `p:${p.Id}`), ...folders.map((f) => `v:${f.Id}`)]) {
		if (ids.has(id)) throw new SolutionFileError(`two places are called "${id}"`);
		ids.add(id);
	}
	const placements: Record<string, FPlaceRef> = {};
	const rawPlacements = raw["Placements"];
	if (rawPlacements !== undefined && !IsObject(rawPlacements)) throw new SolutionFileError("Placements must be an object");
	for (const [path, place] of Object.entries(rawPlacements ?? {})) placements[Normalize(path)] = ReadRef(place, `the place of ${path}`);
	const expanded = IsObject(raw["Expanded"]) ? raw["Expanded"] : {};
	return {
		FileVersion: SolutionFileVersion,
		Mode: raw["Mode"] === ESolutionViewMode.Files ? ESolutionViewMode.Files : ESolutionViewMode.Solution,
		Projects: projects,
		VirtualFolders: folders,
		Placements: placements,
		Hidden: Strings(raw["Hidden"], "Hidden").map(Normalize),
		HiddenPatterns: raw["HiddenPatterns"] === undefined ? defaults.HiddenPatterns : Strings(raw["HiddenPatterns"], "HiddenPatterns"),
		ShowHidden: raw["ShowHidden"] === true,
		Expanded: {
			[ESolutionViewMode.Files]: Strings(expanded[ESolutionViewMode.Files], "Expanded.Files"),
			[ESolutionViewMode.Solution]: expanded[ESolutionViewMode.Solution] === undefined ? defaults.Expanded[ESolutionViewMode.Solution] : Strings(expanded[ESolutionViewMode.Solution], "Expanded.Solution"),
		},
	};
}

/** The file's text: indented JSON, keys in a fixed order, placements sorted, so saving twice gives the same bytes. */
export function SerializeSolution(data: FSolutionData): string {
	const placements = Object.fromEntries(Object.entries(data.Placements).sort(([a], [b]) => (a < b ? -1 : 1)));
	const ordered = {
		FileVersion: data.FileVersion,
		Mode: data.Mode,
		Projects: data.Projects,
		VirtualFolders: data.VirtualFolders,
		Placements: placements,
		Hidden: [...data.Hidden].sort(),
		HiddenPatterns: data.HiddenPatterns,
		ShowHidden: data.ShowHidden,
		Expanded: { [ESolutionViewMode.Files]: [...data.Expanded[ESolutionViewMode.Files]].sort(), [ESolutionViewMode.Solution]: [...data.Expanded[ESolutionViewMode.Solution]].sort() },
	};
	return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** @deprecated Use FSolutionData. */
export type { FSolutionData as SolutionData };

/** @deprecated Use FVisualProject. */
export type { FVisualProject as VisualProject };

/** @deprecated Use FVirtualFolder. */
export type { FVirtualFolder as VirtualFolder };

/** @deprecated Use FPlaceRef. */
export type { FPlaceRef as PlaceRef };

/** @deprecated Use ESolutionViewMode. */
export { ESolutionViewMode as ViewMode };
