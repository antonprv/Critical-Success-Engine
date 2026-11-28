// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ConfigurationOf } from "./BuildModes.ts";
import {
	ApplyRules,
	ExpandEngine,
	RulesFileName,
	type FModuleRulesTarget,
	type FResolvedRules,
	type FRulesConfiguration,
	type FRulesPlatform,
	type FRulesTarget,
} from "../Source/Engine/Modules/ModuleRules.ts";

/**
 * Reads modules' <Module>.Build.ts files for the build (Source/Engine/Modules/
 * ModuleRules.ts). A rules file is plain TypeScript with type imports only:
 * Node runs it as it is (its types stripped), with no engine code loaded.
 */

/** A module's rules for one build, and the file they came from. */
export interface FBuildModuleRules extends FResolvedRules {
	/** The rules file; null when the module has none (see Legacy). */
	File: string | null;
}

/**
 * The build the rules are read for: CSE_PLATFORM ("Desktop" from the tools'
 * Desktop builds; the web otherwise), the configuration of the mode (Dev,
 * Test, Prod: BuildModes.ts).
 */
export function RulesTargetOf(
	mode: string,
	env: NodeJS.ProcessEnv = process.env,
	buildTarget: FRulesTarget = "Game",
): FModuleRulesTarget {
	const platform: FRulesPlatform = env["CSE_PLATFORM"] === "Desktop"
		? "Desktop"
		: "Web";
	const configuration: FRulesConfiguration = ConfigurationOf( mode );

	return {
		Platform: platform,
		Configuration: configuration,
		Target: buildTarget,
	};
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
 * engine's modules (`expand`; not in the engine's own rules, where it is the
 * core).
 */
export async function ReadModuleRules(
	name: string,
	entry: string,
	legacy: readonly string[],
	target: FModuleRulesTarget,
	rulesFile?: string,
	expand = true,
): Promise<FBuildModuleRules> {
	const file = rulesFile ?? RulesFileOf( name, entry );

	if ( rulesFile !== undefined && !existsSync( rulesFile ) ) {
		throw new Error(
			`Module "${ name }": its rules file ${ rulesFile } is not there`,
		);
	}
	if ( !existsSync( file ) ) {
		return { Public: ExpandEngine( legacy ), Private: [], File: null };
	}
	// what the file says in the URL: an edit is read again (Node keeps a
	// module per URL), however soon after the last read
	const content = createHash( "sha1" )
		.update( readFileSync( file ) )
		.digest( "hex" )
		.slice( 0, 16 );
	const url = `${ pathToFileURL( file ).href }?v=${ content }`;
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

	const Names = ( names: string[] ): string[] => (
		expand ? ExpandEngine( names ) : names
	);

	return {
		Public: Names( rules.Public ),
		Private: Names( rules.Private ),
		File: file,
	};
}

/** @deprecated Use FBuildModuleRules. */
export type { FBuildModuleRules as ModuleRulesOf };
