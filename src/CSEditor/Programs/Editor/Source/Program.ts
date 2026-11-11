// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Application } from "@cse/program";
import { EditorForm } from "./EditorForm";

export async function main(): Promise<void> {
	await Application.Run(EditorForm, "EditorShell");
}
