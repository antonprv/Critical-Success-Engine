// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The table editor's start (S6-17): the language the user chose (else the system's), then its one form.
import { GApplication } from "@cse/program";
import { CSTablesRuntime } from "./Generated/CSTables";
import { CSTableEditorForm } from "./TableEditorForm";
import "./table-toolbar.css";

export async function main(): Promise<void> {
	const chosen = GApplication.Host.Settings.Get("TableEditor.Language", "");
	await CSTablesRuntime.SetLanguage(CSTablesRuntime.PickLanguage(chosen === "" ? [...navigator.languages] : [chosen]));
	await GApplication.Run(CSTableEditorForm, "TableEditor");
}
