// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { CSButtonController, CSComboBoxController, CSLabelController, CSListViewController, CSTextBoxController, CSUiDocument, CSUiManager } from "@cse/ui";
import type { FProjectBrowserBuildConfiguration, FProjectBrowserBuildPlatform, FProjectRow, IProjectsApi, FProjectBrowserRunMode, FTemplateRow } from "./Api";
import { ThemeChoices, type ThemeChoice } from "./Themes";

export const BrowserId = "ProjectBrowser";
export const NewProjectId = "NewProject";
const AllGenres = "All genres";
/** The genre of programs (the Program template): applications without the engine, desktop only. */
const ProgramGenre = "Application";

/** Where a project runs and is built for: a browser, or the desktop (then which system: the OS combo shows). */
const PlatformChoices = ["Browser", "Desktop"] as const;
type FProjectBrowserPlatformChoice = typeof PlatformChoices[number];
/** The desktop systems (a build goes to Binaries/<Windows|Linux>/<Configuration>: one executable, Data/, Logs/). */
const OsChoices = ["Windows", "Linux"] as const;
type FProjectBrowserOsChoice = typeof OsChoices[number];
/** The modes: dev (the dev server: runs only) and the three builds. */
const ModeChoices: readonly { Label: string; Configuration: FProjectBrowserBuildConfiguration | null; }[] = [
	{ Label: "dev", Configuration: null },
	{ Label: "build:dev", Configuration: "Dev" },
	{ Label: "build:test", Configuration: "Test" },
	{ Label: "build:prod", Configuration: "Prod" },
];
/** The build combo's modes: the builds alone. */
const BuildModeChoices = ModeChoices.filter((choice) => choice.Configuration !== null);

/** A platform, a system and a configuration as a build's platform ("Browser" builds for the Web). */
const BuildPlatformOf = (platform: FProjectBrowserPlatformChoice, os: FProjectBrowserOsChoice): FProjectBrowserBuildPlatform => (platform === "Browser" ? "Web" : os);
/** The run mode of a platform, a system and a mode (dev: null configuration). */
function RunModeOf(platform: FProjectBrowserPlatformChoice, os: FProjectBrowserOsChoice, configuration: FProjectBrowserBuildConfiguration | null): FProjectBrowserRunMode {
	return configuration === null ? "dev" : `${BuildPlatformOf(platform, os).toLowerCase() as "web" | "windows" | "linux"}:${configuration.toLowerCase() as "dev" | "test" | "prod"}`;
}

type CProjectBrowserList = CSListViewController<{ text: string; }>;
type CProjectBrowserCombo = CSComboBoxController<number>;

/**
 * The project browser (its UI documents: ProjectBrowser and NewProject): the projects the engine and the tools know,
 * a new one from a template (by genre, as Unreal's), opening one in the editor or the UI Designer, forgetting one;
 * and the toolkit's themes. It talks to its host through a IProjectsApi.
 */
export class CSProjectBrowser {
	private _projects: FProjectRow[] = [];
	private _picked = -1;
	private _templates: FTemplateRow[] = [];
	private _shown: FTemplateRow[] = [];
	private _template = -1;
	private _availability: Record<FProjectBrowserRunMode, boolean> | null = null;
	private _building = false;

	/** theme: the index (in ThemeChoices) of the theme the tools start in. */
	public constructor(private readonly _manager: CSUiManager, private readonly _api: IProjectsApi, private readonly _wear: (theme: ThemeChoice) => void, private readonly _theme = 0) {}

	public async Start(): Promise<void> {
		const browser = await this._manager.Show(BrowserId);
		const theme = browser.Controller<CProjectBrowserCombo>("Theme");
		theme.Options.splice(0, theme.Options.length, ...ThemeChoices.map((choice, i) => ({ Value: i, Label: choice.Label })));
		theme.Choose(this._theme);
		browser.On("Theme", "change", (index) => this._wear(ThemeChoices[index as number]!));
		browser.On("Projects", "selection-change", (indices) => {
			this._picked = (indices as number[])[0] ?? -1;
			this.UpdateButtonsInternal(browser);
			void this.ReadAvailabilityInternal();
		});
		// the platform, mode and (for the desktop) system combos of Run and of Build
		for (const action of ["Run", "Build"] as const) {
			Fill(browser.Controller<CProjectBrowserCombo>(`${action}Platform`), PlatformChoices);
			Fill(browser.Controller<CProjectBrowserCombo>(`${action}Os`), OsChoices);
			Fill(browser.Controller<CProjectBrowserCombo>(`${action}Mode`), (action === "Run" ? ModeChoices : BuildModeChoices).map((choice) => choice.Label));
			for (const combo of ["Platform", "Os", "Mode"]) browser.On(`${action}${combo}`, "change", () => this.ShowChoicesInternal(browser));
		}
		this.ShowChoicesInternal(browser);
		browser.On("RunButton", "click", () => void this.RunInternal());
		browser.On("BuildButton", "click", () => void this.BuildInternal());
		browser.On("NewButton", "click", () => void this.OpenNewProjectInternal());
		browser.On("EditorButton", "click", () => void this.OpenEditorInternal());
		browser.On("RegisterButton", "click", () => void this.RegisterInternal());
		browser.On("OpenButton", "click", () => void this.OpenInternal());
		browser.On("RemoveButton", "click", () => void this.RemoveInternal());
		await this.Refresh();
	}

	/** Reads the projects again (and picks the one with this file). */
	public async Refresh(pick?: string): Promise<void> {
		const browser = this._manager.Get(BrowserId)!;
		this._projects = await this._api.List();
		const list = browser.Controller<CProjectBrowserList>("Projects");
		list.SetItems(this._projects.map((p) => ({ text: `${p.Name} - ${p.Template || "no template"} (${p.Genre}) - ${p.File}${p.Exists ? "" : " [missing]"}` })));
		const index = this._projects.findIndex((p) => p.File === pick);
		this._picked = index;
		if (index >= 0) list.Select([index]);
		this.UpdateButtonsInternal(browser);
		await this.ReadAvailabilityInternal();
	}

	private UpdateButtonsInternal(browser: CSUiDocument): void {
		const project = this._projects[this._picked];
		const present = project?.Exists === true;
		browser.Controller<CSButtonController>("EditorButton").SetEnabled(present);
		browser.Controller<CSButtonController>("OpenButton").SetEnabled(present);
		browser.Controller<CSButtonController>("RemoveButton").SetEnabled(project !== undefined);
		// Run waits for a project and for a mode that can run (the build modes only when their files exist); Build for a project and a target.
		const run = browser.Controller<CProjectBrowserCombo>("RunMode").SelectedOption;
		browser.Controller<CSButtonController>("RunButton").SetEnabled(project?.Exists === true && run !== null && run.Disabled !== true && !this._building);
		const build = browser.Controller<CProjectBrowserCombo>("BuildPlatform").SelectedOption;
		browser.Controller<CSButtonController>("BuildButton").SetEnabled(project?.Exists === true && build !== null && build.Disabled !== true && !this._building);
	}

	/** The platform, mode and system picked in a section (Run or Build). */
	private PickedInternal(browser: CSUiDocument, action: "Run" | "Build"): { Platform: FProjectBrowserPlatformChoice; Os: FProjectBrowserOsChoice; Configuration: FProjectBrowserBuildConfiguration | null; } {
		const modes = action === "Run" ? ModeChoices : BuildModeChoices;
		return {
			Platform: PlatformChoices[browser.Controller<CProjectBrowserCombo>(`${action}Platform`).SelectedIndex]!,
			Os: OsChoices[browser.Controller<CProjectBrowserCombo>(`${action}Os`).SelectedIndex]!,
			Configuration: modes[browser.Controller<CProjectBrowserCombo>(`${action}Mode`).SelectedIndex]!.Configuration,
		};
	}

	/**
	 * Shows the system combo for the desktop alone, greys out what can't be picked - a program has no browser build; dev
	 * runs a game in the browser and a program on the desktop; a build mode runs once its build is there - and keeps
	 * a pick that went grey off the run.
	 */
	private ShowChoicesInternal(browser: CSUiDocument): void {
		const project = this._projects[this._picked];
		const program = project?.Genre === ProgramGenre;
		for (const action of ["Run", "Build"] as const) {
			const platforms = browser.Controller<CProjectBrowserCombo>(`${action}Platform`);
			platforms.Options.forEach((option, i) => { option.Disabled = program && PlatformChoices[i] === "Browser"; });
			if (program && platforms.SelectedIndex === 0) platforms.Choose(1);
			browser.Controller<CProjectBrowserCombo>(`${action}Os`).SetVisible(PlatformChoices[platforms.SelectedIndex] === "Desktop");
		}
		const { Platform, Os } = this.PickedInternal(browser, "Run");
		const modes = browser.Controller<CProjectBrowserCombo>("RunMode");
		modes.Options.forEach((option, i) => {
			const mode = RunModeOf(Platform, Os, ModeChoices[i]!.Configuration);
			const dev = mode !== "dev" || program === (Platform === "Desktop");
			option.Disabled = !dev || !(this._availability?.[mode] ?? false);
		});
		this.UpdateButtonsInternal(browser);
	}

	/** Asks which run modes the picked project has (its build files) and greys out the ones it has not. */
	private async ReadAvailabilityInternal(): Promise<void> {
		const browser = this._manager.Get(BrowserId)!;
		const project = this._projects[this._picked];
		const availability = project?.Exists ? await this._api.RunModes(project.File) : null;
		if (this._projects[this._picked] !== project) return;
		this._availability = availability;
		this.ShowChoicesInternal(browser);
	}

	private StatusInternal(text: string): void {
		this._manager.Get(BrowserId)!.Controller<CSLabelController>("Status").Label = text;
	}

	private async OpenEditorInternal(): Promise<void> {
		const project = this._projects[this._picked]!;
		this.StatusInternal(`Opening ${project.Name} in the editor...`);
		try {
			await this._api.OpenInEditor(project.File);
			this.StatusInternal(`${project.Name} is open in the editor.`);
		} catch (error) {
			this.StatusInternal(`${project.Name} did not open in the editor: ${(error as Error).message}`);
		}
	}

	private async OpenInternal(): Promise<void> {
		const project = this._projects[this._picked]!;
		await this._api.OpenInDesigner(project.File);
		this.StatusInternal(`Opening ${project.Name} in the UI Designer.`);
	}

	private async RunInternal(): Promise<void> {
		const browser = this._manager.Get(BrowserId)!;
		const project = this._projects[this._picked]!;
		const picked = this.PickedInternal(browser, "Run");
		const mode = RunModeOf(picked.Platform, picked.Os, picked.Configuration);
		const label = Label(picked);
		this.StatusInternal(mode === "dev" ? `Starting the dev server of ${project.Name}...` : `Opening the ${label} build of ${project.Name}...`);
		try {
			await this._api.Run(project.File, mode);
			this.StatusInternal(`${project.Name} runs (${label}).`);
		} catch (error) {
			this.StatusInternal(`${project.Name} did not run: ${(error as Error).message}`);
		}
	}

	private async BuildInternal(): Promise<void> {
		const browser = this._manager.Get(BrowserId)!;
		const project = this._projects[this._picked]!;
		const picked = this.PickedInternal(browser, "Build");
		const label = Label(picked);
		this._building = true;
		this.UpdateButtonsInternal(browser);
		this.StatusInternal(`Building ${project.Name} (${label})...`);
		try {
			const { Directory, Executable } = await this._api.Build(project.File, BuildPlatformOf(picked.Platform, picked.Os), picked.Configuration!);
			this.StatusInternal(`Built ${project.Name} (${label}): ${Executable ?? Directory}`);
		} catch (error) {
			this.StatusInternal(`The build of ${project.Name} failed: ${(error as Error).message}`);
		} finally {
			this._building = false;
			await this.ReadAvailabilityInternal();
		}
	}

	/** Lists a .cseproject made outside the browser: picks the file in the system's dialog and registers it. */
	private async RegisterInternal(): Promise<void> {
		try {
			const file = await this._api.PickProjectFile();
			if (file === null) return;
			const { File, Name } = await this._api.Register(file);
			await this.Refresh(File);
			this.StatusInternal(`${Name} is listed: the engine and the tools know it now.`);
		} catch (error) {
			this.StatusInternal(`The project was not added: ${(error as Error).message}`);
		}
	}

	private async RemoveInternal(): Promise<void> {
		const project = this._projects[this._picked]!;
		await this._api.Remove(project.File);
		await this.Refresh();
		this.StatusInternal(`${project.Name} is no longer listed (its files are kept).`);
	}

	//#region new project

	private async OpenNewProjectInternal(): Promise<void> {
		const dialog = await this._manager.Show(NewProjectId);
		this._templates = await this._api.Templates();
		const genres = [AllGenres, ...new Set(this._templates.map((t) => t.Genre))];
		const genre = dialog.Controller<CProjectBrowserCombo>("Genre");
		genre.Options.splice(0, genre.Options.length, ...genres.map((label, i) => ({ Value: i, Label: label })));
		dialog.On("Genre", "change", (index) => this.ShowTemplatesInternal(dialog, genres[index as number]!));
		dialog.On("Templates", "selection-change", (indices) => {
			this._template = (indices as number[])[0] ?? -1;
			dialog.Controller<CSLabelController>("Description").Label = this._shown[this._template]?.Description ?? "";
			void this.CheckInternal(dialog);
		});
		dialog.On("Name", "change", () => void this.CheckInternal(dialog));
		dialog.On("Location", "change", () => void this.CheckInternal(dialog));
		dialog.On("BrowseButton", "click", () => void this.BrowseInternal(dialog));
		dialog.On("CreateButton", "click", () => void this.CreateInternal(dialog));
		dialog.On("CancelButton", "click", () => this._manager.Hide(NewProjectId));
		dialog.Controller<CSTextBoxController>("Location").SetValue(await this._api.DefaultLocation());
		this._template = -1;
		this.ShowTemplatesInternal(dialog, AllGenres);
	}

	/** Lists the templates of a genre; the one already picked stays picked when the genre still has it (else the first). */
	private ShowTemplatesInternal(dialog: CSUiDocument, genre: string, keep: string | undefined = this._shown[this._template]?.Name): void {
		this._shown = this._templates.filter((t) => genre === AllGenres || t.Genre === genre);
		const list = dialog.Controller<CProjectBrowserList>("Templates");
		list.SetItems(this._shown.map((t) => ({ text: t.Title })));
		this._template = -1;
		if (this._shown.length > 0) list.Select([FMath.Max(0, this._shown.findIndex((t) => t.Name === keep))]);
		else void this.CheckInternal(dialog);
	}

	/** Says what stands in the way of creating, and enables Create when nothing does. */
	private async CheckInternal(dialog: CSUiDocument): Promise<boolean> {
		const name = dialog.Controller<CSTextBoxController>("Name").Value;
		const location = dialog.Controller<CSTextBoxController>("Location").Value;
		const problem = !this._shown[this._template] ? "Pick a template."
			: name === "" ? "Name the project."
			: location === "" ? "Choose where it goes."
			: await this._api.NameProblem(name);
		dialog.Controller<CSLabelController>("Problem").Label = problem ?? "";
		dialog.Controller<CSButtonController>("CreateButton").SetEnabled(problem === null);
		return problem === null;
	}

	private async BrowseInternal(dialog: CSUiDocument): Promise<void> {
		const folder = await this._api.PickFolder();
		if (folder === null) return;
		dialog.Controller<CSTextBoxController>("Location").SetValue(folder);
		await this.CheckInternal(dialog);
	}

	private async CreateInternal(dialog: CSUiDocument): Promise<void> {
		if (!await this.CheckInternal(dialog)) return;
		const name = dialog.Controller<CSTextBoxController>("Name").Value;
		try {
			const { File } = await this._api.Create({ Template: this._shown[this._template]!.Name, Name: name, Location: dialog.Controller<CSTextBoxController>("Location").Value });
			this._manager.Hide(NewProjectId);
			await this.Refresh(File);
			this.StatusInternal(`Created ${name}: the engine and the tools know it now.`);
		} catch (error) {
			dialog.Controller<CSLabelController>("Problem").Label = (error as Error).message;
		}
	}

	//#endregion
}

/** Puts a combo's choices in (the first picked). */
function Fill(combo: CProjectBrowserCombo, labels: readonly string[]): void {
	combo.Options.splice(0, combo.Options.length, ...labels.map((label, i) => ({ Value: i, Label: label })));
	combo.Choose(0);
}

/** A pick as the status line says it: "Desktop (Windows) - build:test". */
function Label(picked: { Platform: FProjectBrowserPlatformChoice; Os: FProjectBrowserOsChoice; Configuration: FProjectBrowserBuildConfiguration | null; }): string {
	const where = picked.Platform === "Desktop" ? `Desktop (${picked.Os})` : picked.Platform;
	return `${where} - ${picked.Configuration === null ? "dev" : `build:${picked.Configuration.toLowerCase()}`}`;
}

/** @deprecated Use CSProjectBrowser. */
export { CSProjectBrowser as ProjectBrowser };
