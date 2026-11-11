// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ParseUiManifest } from "@cse/ui";
import { StartProgram } from "@cse/program";
import { main } from "../Source/Program";
import manifestText from "../Content/UI/Ui.manifest.json?raw";
import editorText from "../Content/UI/EditorShell.ui.json?raw";

const manifest = ParseUiManifest(manifestText);

void StartProgram(document.getElementById("program")!, {
	Name: "Editor",
	Manifest: manifest,
	Documents: { "EditorShell.ui.json": editorText },
	Main: main,
}).then(() => {
	document.documentElement.dataset["cseReady"] = "1";
}, (error: Error) => {
	console.error(`The editor did not start: ${error.stack ?? error.message}`);
});
