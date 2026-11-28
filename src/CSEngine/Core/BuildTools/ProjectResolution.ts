// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
	ParseProject, type FCseProject,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";
import { FindProject } from "./Projects.ts";

export interface FResolvedProject {
	File: string;
	Directory: string;
	Project: FCseProject;
}

/** The single .cseproject of a folder. */
function DescriptorIn( directory: string ): string {
	const files = readdirSync( directory )
		.filter( ( f ) => f.endsWith( ".cseproject" ) )
		.sort();

	if ( files.length === 0 ) {
		throw new Error( `${ directory } has no .cseproject` );
	}
	if ( files.length > 1 ) {
		throw new Error(
			`${ directory } has more than one `
				+ `.cseproject: ${ files.join( ", " ) }`,
		);
	}
	return join( directory, files[0]! );
}

/**
 * The project's C# scripts: the .csproj at its root (a name), or null when it
 * has none.
 */
export function CSharpProjectIn( directory: string ): string | null {
	const files = readdirSync( directory )
		.filter( ( f ) => f.endsWith( ".csproj" ) )
		.sort();

	if ( files.length > 1 ) {
		throw new Error(
			`${ directory } has more than one .csproj: ${ files.join( ", " ) }`,
		);
	}
	return files[0] ?? null;
}

/**
 * Finds the project to build: a .cseproject, a folder holding one, a registered
 * project's name, or the default.
 */
export function ResolveProject(
	request: string | undefined,
	options: {
		Registry: string; Default: string;
	},
): FResolvedProject {
	const asked = request || options.Default;
	const path = resolve( asked );
	let file: string;

	if ( existsSync( path ) && statSync( path ).isDirectory() ) {
		file = DescriptorIn( path );
	}
	else if ( existsSync( path ) ) {
		file = path;
	}
	else {
		const registered = FindProject( options.Registry, asked );

		if ( !registered ) {
			throw new Error(
				`No project "${ asked }": not a .cseproject, not a project `
					+ `folder, and not registered in ${ options.Registry }`,
			);
		}
		file = registered.File;
	}
	return {
		File: file,
		Directory: dirname( file ),
		Project: ParseProject( readFileSync( file, "utf8" ) ),
	};
}

/** @deprecated Use FResolvedProject. */
export type { FResolvedProject as ResolvedProject };
