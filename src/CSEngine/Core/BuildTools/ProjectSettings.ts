// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ParseInputManifest } from "../Source/Engine/Input/InputActions.ts";
import {
	DefaultGraphics,
	GraphicsPath,
	ParseGraphicsPreferences,
} from "../Source/Engine/Projects/GraphicsPreferences.ts";
import {
	type FCseProject,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";

/**
 * The project's input manifests, read now: a broken one fails the build, naming
 * it and its file.
 */
export function InputManifestsOf(
	directory: string,
	project: FCseProject,
): Record<string, unknown> {
	return Object.fromEntries(
		project.Input.Manifests.map( ( {
			Id, Path,
		} ) => {
			const file = join( directory, Path );

			try {
				return [Id, ParseInputManifest( readFileSync( file, "utf8" ) )];
			} catch ( error ) {
				throw new Error(
					`Input manifest "${ Id }" `
					+ `(${ file }): ${ ( error as Error ).message }`,
				);
			}
		} ),
	);
}

export function ProjectGraphics( directory: string ) {
	const graphicsFile = join( directory, GraphicsPath );

	return existsSync( graphicsFile )
		? ParseGraphicsPreferences( readFileSync( graphicsFile, "utf8" ) )
		: DefaultGraphics;
}
