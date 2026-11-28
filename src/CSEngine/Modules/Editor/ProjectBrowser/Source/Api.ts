// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A project the engine and the tools know (the registry's entry, and whether its file is still there). */
export interface FProjectRow {
	Name: string;
	File: string;
	Template: string;
	Genre: string;
	LastOpened: string;
	Exists: boolean;
}

/** A template a project starts from. */
export interface FTemplateRow {
	Name: string;
	Title: string;
	Description: string;
	Genre: string;
}

/** How a project runs: the dev server, or a finished build of a platform and configuration (Binaries/<Web|Windows|Linux>/<Dev|Test|Prod>). */
export type FProjectBrowserRunMode = "dev" | `${"web" | "windows" | "linux"}:${"dev" | "test" | "prod"}`;
/** Dev: readable; Test: hardened, with the developer console; Prod: hardened, without it. */
export type FProjectBrowserBuildConfiguration = "Dev" | "Test" | "Prod";
/**
 * Web: the static site, for a browser. Windows, Linux: the desktop game - one executable with its site in Data/ beside
 * it, and Logs/ but in a Prod build. Each goes to Binaries/<platform>/<configuration>.
 */
export type FProjectBrowserBuildPlatform = "Web" | "Windows" | "Linux";

/** Every run mode, in order. */
export const RunModes: readonly FProjectBrowserRunMode[] = ["dev", ...(["web", "windows", "linux"] as const).flatMap((platform) => (["dev", "test", "prod"] as const).map((configuration) => `${platform}:${configuration}` as const))];

/** What the project browser asks of its host: the desktop app (over IPC), or the memory (a browser, tests). */
export interface IProjectsApi {
	List(): Promise<FProjectRow[]>;
	Templates(): Promise<FTemplateRow[]>;
	/** Why a name can't be a project's (null: it can). */
	NameProblem(name: string): Promise<string | null>;
	/** Where new projects go unless the player chooses another folder. */
	DefaultLocation(): Promise<string>;
	/** A folder chosen in the system's dialog (null: cancelled). */
	PickFolder(): Promise<string | null>;
	Create(options: { Template: string; Name: string; Location: string; }): Promise<{ File: string; }>;
	/** A .cseproject chosen in the system's dialog (null: cancelled). */
	PickProjectFile(): Promise<string | null>;
	/** Lists a .cseproject made outside the browser, so the engine and the tools know it (its files stay where they are). */
	Register(file: string): Promise<{ File: string; Name: string; }>;
	/** Forgets a project (its files stay). */
	Remove(file: string): Promise<void>;
	OpenInDesigner(file: string): Promise<void>;
	/** Starts the editor on this project and shows it. */
	OpenInEditor(file: string): Promise<void>;
	/** Which run modes a project can use now (a build mode needs that build in Binaries/<platform>/<configuration>). */
	RunModes(file: string): Promise<Record<FProjectBrowserRunMode, boolean>>;
	/** dev starts the dev server (a game in the browser, a program in its window); web:* opens the finished build in the browser, windows:* and linux:* run its executable (on its own system). */
	Run(file: string, mode: FProjectBrowserRunMode): Promise<void>;
	/** Builds into the project's Binaries/<platform>/<configuration>; resolves with that folder. */
	Build(file: string, platform: FProjectBrowserBuildPlatform, configuration: FProjectBrowserBuildConfiguration): Promise<{ Directory: string; Executable?: string; }>;
}

/** The desktop app's preload puts its API here. */
declare global {
	interface Window { cse?: { projects?: IProjectsApi; }; }
}

const Identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Projects in memory: the project browser in a plain browser (a preview), and its tests. Same naming rules as the engine's. */
export class CSMemoryProjectsApi implements IProjectsApi {
	public readonly Opened: string[] = [];
	public readonly Edited: string[] = [];
	public readonly Ran: { File: string; Mode: FProjectBrowserRunMode; }[] = [];
	public readonly Built: { File: string; Platform: FProjectBrowserBuildPlatform; Configuration: FProjectBrowserBuildConfiguration; }[] = [];
	private readonly _builds = new Set<string>();
	/** What the "system dialog" answers next. */
	public NextFolder: string | null = null;
	/** What the "system dialog" answers next for a project file. */
	public NextFile: string | null = null;

	public constructor(private readonly _projects: FProjectRow[] = [], private readonly _templates: FTemplateRow[] = [], private readonly _location = "/projects") {}

	public async List(): Promise<FProjectRow[]> { return this._projects.map((p) => ({ ...p })); }
	public async Templates(): Promise<FTemplateRow[]> { return this._templates.map((t) => ({ ...t })); }
	public async DefaultLocation(): Promise<string> { return this._location; }
	public async PickFolder(): Promise<string | null> { return this.NextFolder; }
	public async PickProjectFile(): Promise<string | null> { return this.NextFile; }

	public async Register(file: string): Promise<{ File: string; Name: string; }> {
		if (!file.toLowerCase().endsWith(".cseproject")) throw new Error(`${file} is not a .cseproject`);
		const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1, -".cseproject".length);
		const index = this._projects.findIndex((p) => p.File === file);
		if (index >= 0) this._projects.splice(index, 1);
		this._projects.unshift({ Name: name, File: file, Template: "", Genre: "", LastOpened: new Date(0).toISOString(), Exists: true });
		return { File: file, Name: name };
	}

	public async NameProblem(name: string): Promise<string | null> {
		if (!Identifier.test(name)) return `"${name}" must start with a letter and hold only letters, digits and _`;
		if (this._projects.some((p) => p.Name === name)) return `There is a project called ${name} already`;
		return null;
	}

	public async Create(options: { Template: string; Name: string; Location: string; }): Promise<{ File: string; }> {
		const problem = await this.NameProblem(options.Name);
		if (problem) throw new Error(problem);
		const template = this._templates.find((t) => t.Name === options.Template);
		if (!template) throw new Error(`There is no template "${options.Template}"`);
		const file = `${options.Location}/${options.Name}/${options.Name}.cseproject`;
		this._projects.unshift({ Name: options.Name, File: file, Template: template.Name, Genre: template.Genre, LastOpened: new Date(0).toISOString(), Exists: true });
		return { File: file };
	}

	public async Remove(file: string): Promise<void> {
		const index = this._projects.findIndex((p) => p.File === file);
		if (index >= 0) this._projects.splice(index, 1);
	}

	public async OpenInDesigner(file: string): Promise<void> { this.Opened.push(file); }
	public async OpenInEditor(file: string): Promise<void> { this.Edited.push(file); }

	public async RunModes(file: string): Promise<Record<FProjectBrowserRunMode, boolean>> {
		const has = (mode: FProjectBrowserRunMode): boolean => mode === "dev" || [...this._builds].some((build) => build.startsWith(`${file}|`) && build.endsWith(`|${mode}`));
		return Object.fromEntries(RunModes.map((mode) => [mode, has(mode)])) as Record<FProjectBrowserRunMode, boolean>;
	}

	public async Run(file: string, mode: FProjectBrowserRunMode): Promise<void> {
		if (!(await this.RunModes(file))[mode]) throw new Error(`There is no build for ${mode}`);
		this.Ran.push({ File: file, Mode: mode });
	}

	public async Build(file: string, platform: FProjectBrowserBuildPlatform, configuration: FProjectBrowserBuildConfiguration): Promise<{ Directory: string; Executable?: string; }> {
		this._builds.add(`${file}|${platform.toLowerCase()}:${configuration.toLowerCase()}`);
		this.Built.push({ File: file, Platform: platform, Configuration: configuration });
		return { Directory: `${file.slice(0, file.lastIndexOf("/"))}/Binaries/${platform}/${configuration}` };
	}
}

/** @deprecated Use FProjectRow. */
export type { FProjectRow as ProjectRow };

/** @deprecated Use FTemplateRow. */
export type { FTemplateRow as TemplateRow };

/** @deprecated Use IProjectsApi. */
export type { IProjectsApi as ProjectsApi };

/** @deprecated Use CSMemoryProjectsApi. */
export { CSMemoryProjectsApi as MemoryProjectsApi };

/** @deprecated Use FProjectBrowserRunMode. */
export type { FProjectBrowserRunMode as RunMode };

/** @deprecated Use FProjectBrowserBuildConfiguration. */
export type { FProjectBrowserBuildConfiguration as BuildConfiguration };

/** @deprecated Use FProjectBrowserBuildPlatform. */
export type { FProjectBrowserBuildPlatform as BuildPlatform };
