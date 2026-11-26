// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import { CreateProject, FindProject, ListProjects, ListTemplates, ProjectNameProblem, RegisterProject, UnregisterProject } from "../../../../Core/BuildTools/Projects.ts";

export interface FProjectRow { Name: string; File: string; Template: string; Genre: string; LastOpened: string; Exists: boolean; }
export interface FTemplateRow { Name: string; Title: string; Description: string; Genre: string; }

/** The project browser's work in the desktop app: the engine's project registry and templates (Core/BuildTools/Projects). */
export class CSProjectsService {
	public constructor(private readonly _options: { Registry: string; TemplatesDirectory: string; Home?: string; }) {}

	public List(): FProjectRow[] {
		return ListProjects(this._options.Registry).map((p) => ({ Name: p.Name, File: p.File, Template: p.Template, Genre: p.Genre, LastOpened: p.LastOpened, Exists: p.Exists }));
	}

	public Templates(): FTemplateRow[] {
		return ListTemplates(this._options.TemplatesDirectory).map((t) => ({ Name: t.Name, Title: t.Title, Description: t.Description, Genre: t.Genre }));
	}

	/** Why a name can't be a new project's: the engine's naming rules, and a project of that name already known. */
	public NameProblem(name: string): string | null {
		return ProjectNameProblem(name) ?? (FindProject(this._options.Registry, name) ? `There is a project called ${name} already` : null);
	}

	/** Where new projects go unless the player chooses another folder. */
	public DefaultLocation(): string {
		return join(this._options.Home ?? homedir(), "CSE Projects");
	}

	public Create(options: { Template: string; Name: string; Location: string; }): { File: string; } {
		const { File } = CreateProject({ ...options, TemplatesDirectory: this._options.TemplatesDirectory, Registry: this._options.Registry });
		return { File };
	}

	/** Lists a .cseproject made outside the browser (a damaged descriptor is an error with its reason). */
	public Register(file: string): { File: string; Name: string; } {
		if (extname(file).toLowerCase() !== ".cseproject") throw new Error(`${file} is not a .cseproject`);
		if (!existsSync(file)) throw new Error(`${file} does not exist`);
		const { File, Name } = RegisterProject(this._options.Registry, file);
		return { File, Name };
	}

	/** Forgets a project (its files stay). */
	public Remove(file: string): void {
		UnregisterProject(this._options.Registry, file);
	}

	public Exists(file: string): boolean { return existsSync(file); }
}

/** @deprecated Use FProjectRow. */
export type { FProjectRow as ProjectRow };

/** @deprecated Use FTemplateRow. */
export type { FTemplateRow as TemplateRow };

/** @deprecated Use CSProjectsService. */
export { CSProjectsService as ProjectsService };
