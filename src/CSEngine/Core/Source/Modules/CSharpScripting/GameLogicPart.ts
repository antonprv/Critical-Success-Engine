// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { LoadScriptsWasm, CSScriptRuntime } from "@cse/scripting";
import { CSCSharpScriptingInstaller } from "./Installer";

/**
 * The CSharpScripting module's part in the game logic worker: the .NET
 * runtime of the project's C# components and what boots it. Reached through
 * virtual:cse/part/CSharpGameLogic, only in a build with the module.
 */
export const Part = {
	Runtime: CSScriptRuntime,
	Load: LoadScriptsWasm,
	Installer: CSCSharpScriptingInstaller,
};
