// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn, type SpawnSyncReturns } from "node:child_process";

export type FScriptsBuildResult = Pick<
	SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "error"
>;
export type FBuildRunDevCommand = (
	command: string,
	args: string[],
	options: { cwd: string; encoding: "utf8"; signal: AbortSignal; },
) => Promise<FScriptsBuildResult>;

/** Never block Vite's HTTP event loop on a project-specific managed publish. */
export const RunDevBuild: FBuildRunDevCommand = ( command, args, options ) => (
	new Promise( resolvePromise => {
		const child = spawn( command, args, {
			cwd: options.cwd, signal: options.signal, windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
		} );
		let stdout = "";
		let stderr = "";
		let error: Error | undefined;
		child.stdout.on( "data", ( chunk: Buffer ) => {
			stdout = ( stdout + chunk.toString() ).slice( -65536 );
		} );
		child.stderr.on( "data", ( chunk: Buffer ) => {
			stderr = ( stderr + chunk.toString() ).slice( -65536 );
		} );
		child.once( "error", failure => {
			error = failure;
		} );
		child.once( "close", status => {
			resolvePromise(
				{ status, stdout, stderr, ...( error ? { error } : {} ) },
			);
		} );
	} )
);
