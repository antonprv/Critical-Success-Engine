// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSEventHub } from "@cse/core/events";
import type { CSSettingsStorage } from "@cse/core/Engine/Storage/SettingsStorage";
import { CSUiScript, type CSUiDocument, type CSUiManager, type UiManifest, type CSUiScriptRegistry } from "@cse/ui";
import type { IProgramNative } from "./Native";

/**
 * A program made from the Program template (S6-14): an application with no engine, as a Windows Forms one. Its
 * Program.ts has `main(args)`, which runs its main form:
 *
 * ```ts
 * export function main(args: string[]): void {
 *     GApplication.Run(CSMainForm, "MainForm");   // the form's class, and its UI document's Id
 * }
 * ```
 *
 * A form is the code behind a UI document (a UiScript: OnConstruct, OnLoad, OnShown, OnClosing, OnClosed...) with the
 * program's services. Closing the main form ends the program.
 */

export type FApplicationEvents = {
	/** The program starts: main(args) is about to run. */
	startup: [args: string[]];
	/** The program ends, with its exit code: settings are written after this. */
	exit: [code: number];
};

/** What the page that hosts a program gives it (App/Main.ts in the desktop app, the tests). */
export interface IProgramHost {
	/** The program's documents (the manager's manifest: a form's class goes into its entry). */
	Manifest: UiManifest;
	Manager: CSUiManager;
	Scripts: CSUiScriptRegistry;
	Native: IProgramNative;
	Settings: CSSettingsStorage;
}

/** A form class: a CSUiScript with no constructor arguments. */
export type IFormConstructor = new () => CSProgramForm;

export class CSProgramApplication {
	public readonly Events = new CSEventHub<FApplicationEvents>();
	private _host: IProgramHost | null = null;
	private _args: string[] = [];
	private _main: string | null = null;
	private _exited = false;

	/** The command line after the program (main's args). */
	public get Args(): readonly string[] { return this._args; }
	/** The Id of the main form's document (null before Run). */
	public get MainForm(): string | null { return this._main; }
	public get Host(): IProgramHost {
		if (!this._host) throw new Error("The program has not started: Application.Start comes first (the program's page does it)");
		return this._host;
	}

	/** The page starts the program: the services, then main(args). */
	public async Start(host: IProgramHost, main: (args: string[]) => void | Promise<void>): Promise<void> {
		this._host = host;
		this._exited = false;
		this._main = null;
		this._args = await host.Native.Args();
		await host.Settings.Open();
		this.Events.Emit("startup", this._args);
		await main(this._args);
	}

	/** Shows the main form: its document, with `form` as the code behind it. When it closes, the program ends. */
	public async Run(form: IFormConstructor, documentId: string): Promise<CSUiDocument> {
		const document = await this.ShowForm(form, documentId);
		this._main = documentId;
		document.Events.On("closed", () => void this.Exit());
		return document;
	}

	/** Shows another form (a tool window, a dialog that isn't modal). */
	public async ShowForm(form: IFormConstructor, documentId: string): Promise<CSUiDocument> {
		const host = this.Host;
		const entry = host.Manifest.Documents.find((d) => d.Id === documentId);
		if (!entry) throw new Error(`The program has no UI document "${documentId}" (its Content/UI/Ui.manifest.json lists: ${host.Manifest.Documents.map((d) => d.Id).join(", ")})`);
		const name = `Form:${documentId}`;
		if (!host.Scripts.Names.includes(name)) host.Scripts.Register(name, form);
		entry.Script = name;
		return host.Manager.Show(documentId);
	}

	/** Ends the program: the exit event, the settings written, the window closed. */
	public async Exit(code = 0): Promise<void> {
		if (this._exited) return;
		this._exited = true;
		const host = this.Host;
		this.Events.Emit("exit", code);
		await host.Settings.Flush();
		await host.Native.Quit(code);
	}
}

/** The one application of the page. */
export const GApplication = new CSProgramApplication();

/** A program's form: the code behind one of its UI documents, with the program's services. */
export class CSProgramForm extends CSUiScript {
	protected get Application(): CSProgramApplication { return GApplication; }
	/** The program's settings (kept between runs). */
	protected get Settings(): CSSettingsStorage { return GApplication.Host.Settings; }
	/** The system's dialogs and the files they pick. */
	protected get Native(): IProgramNative { return GApplication.Host.Native; }
}

/** @deprecated Use FApplicationEvents. */
export type { FApplicationEvents as ApplicationEvents };

/** @deprecated Use IProgramHost. */
export type { IProgramHost as ProgramHost };

/** @deprecated Use IFormConstructor. */
export type { IFormConstructor as FormClass };

/** @deprecated Use CSProgramApplication. */
export { CSProgramApplication as ProgramApplication };

/** @deprecated Use CSProgramForm. */
export { CSProgramForm as Form };

/** @deprecated Use GApplication. */
export { GApplication as Application };
