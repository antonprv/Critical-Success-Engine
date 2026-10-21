// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	ApplyRules,
	ExpandEngine,
	RulesFileName,
	type ModuleRulesTarget,
	type ResolvedRules,
	type RulesConfiguration,
	type RulesPlatform,
} from "../Source/Engine/Modules/ModuleRules.ts";

/**
 * Reads modules' <Module>.Build.ts files for the build (Source/Engine/Modules/
 * ModuleRules.ts). A rules file is plain TypeScript with type imports only:
 * Node runs it as it is (its types stripped), with no engine code loaded.
 */

/** A module's rules for one build, and the file they came from. */
export interface ModuleRulesOf extends ResolvedRules {
	/** The rules file; null when the module has none (see Legacy). */
	File: string | null;
}

/**
 * The build the rules are read for: CSE_PLATFORM ("Desktop" from the tools'
 * Desktop builds; the web otherwise), Dev in development mode.
 */
export function RulesTargetOf(
	mode: string,
	env: NodeJS.ProcessEnv = process.env,
): ModuleRulesTarget {
	const platform: RulesPlatform = env["CSE_PLATFORM"] === "Desktop"
		? "Desktop"
		: "Web";
	const configuration: RulesConfiguration = mode === "development"
		? "Dev"
		: "Prod";

	return { Platform: platform, Configuration: configuration, Target: "Game" };
}

/** Where a module's rules file is: next to its entry. */
export const RulesFileOf = ( name: string, entry: string ): string => join(
	dirname( entry ),
	RulesFileName( name ),
);

/**
 * A module's rules: from its rules file (`rulesFile`, else <name>.Build.ts
 * next to its entry), else (a project from before rules files) the
 * dependencies its descriptor lists, as public ones. "Engine" is put as the
 * engine's modules.
 */
export async function ReadModuleRules(
	name: string,
	entry: string,
	legacy: readonly string[],
	target: ModuleRulesTarget,
	rulesFile?: string,
): Promise<ModuleRulesOf> {
	const file = rulesFile ?? RulesFileOf( name, entry );

	if ( rulesFile !== undefined && !existsSync( rulesFile ) ) {
		throw new Error(
			`Module "${ name }": its rules file ${ rulesFile } is not there`,
		);
	}
	if ( !existsSync( file ) ) {
		return { Public: ExpandEngine( legacy ), Private: [], File: null };
	}
	// the file's time in the URL: an edit is read again by a running server
	// (whole milliseconds: Vite would take "1792556626195.2192" for an
	// extension)
	const time = Math.round( statSync( file ).mtimeMs );
	const url = `${ pathToFileURL( file ).href }?t=${ time }`;
	let exported: unknown;

	try {
		exported = ( await import( /* @vite-ignore */ url ) as {
			default?: unknown;
		} ).default;
	} catch ( error ) {
		throw new Error(
			`${ file } could not be read: ${ ( error as Error ).message }`,
		);
	}
	const rules = ApplyRules( exported, target, file );

	return {
		Public: ExpandEngine( rules.Public ),
		Private: ExpandEngine( rules.Private ),
		File: file,
	};
}
