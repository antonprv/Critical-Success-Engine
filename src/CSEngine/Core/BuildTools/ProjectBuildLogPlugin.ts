// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { stripVTControlCharacters } from "node:util";
import type { Logger, Plugin } from "vite";
import { WriteBuildLog } from "./BuildLog.ts";
import type { FProjectLogRecord } from "./ProjectLogFile.ts";

const MaxWarnings = 64;
const MaxMessageCharacters = 4096;

export function ProjectBuildLogPlugin(
	directory: string, project: string,
): Plugin {
	let logger: Logger;
	let failure: Error | undefined;
	let pending = false;
	let completed = false;
	let sequence = 0;
	const warnings: FProjectLogRecord[] = [];
	const record = (
		severity: FProjectLogRecord["Severity"], message: string,
	): FProjectLogRecord => ( {
		Sequence: ++sequence, Time: new Date().toISOString(),
		Severity: severity, Category: "ViteBuild",
		Message: stripVTControlCharacters( message )
			.slice( 0, MaxMessageCharacters ), Project: project,
	} );

	return {
		name: "cse-project-build-log",
		apply: "build",
		configResolved( config ) {
			logger = config.logger;
		},
		buildStart: {
			order: "pre",
			sequential: true,
			handler() {
				pending = true;
				completed = false;
				warnings.length = 0;
				sequence = 0;
				failure = undefined;
			},
		},
		onLog( level, log ) {
			if ( level === "warn" ) {
				const file = log.loc?.file ?? log.id;
				warnings.push( record( "Warning", file
					? `${ file }: ${ log.message }` : log.message ) );
				if ( warnings.length > MaxWarnings ) {
					warnings.shift();
				}
			}
		},
		buildEnd( error ) {
			failure = error;
		},
		renderStart() {
			completed = false;
		},
		renderError( error ) {
			failure = error;
		},
		generateBundle: {
			order: "post",
			handler( _options, _bundle, isWrite ) {
				completed = !isWrite;
			},
		},
		writeBundle: {
			order: "post",
			sequential: true,
			handler() {
				completed = true;
			},
		},
		closeBundle( error ) {
			if ( !pending ) {
				return;
			}
			pending = false;
			const cause = error ?? failure;
			const success = completed && !cause;
			const diagnostic = cause?.message ?? "Output did not complete";
			const result = success ? "Vite build succeeded"
				: `Vite build failed\n${ diagnostic }`;

			try {
				WriteBuildLog( directory, [
					...warnings, record( success ? "Info" : "Error", result ),
				] );
			}
			catch ( writeError ) {
				logger.warn( `vite: could not write Build.log: ${
					String( writeError ) }` );
			}
		},
	};
}
