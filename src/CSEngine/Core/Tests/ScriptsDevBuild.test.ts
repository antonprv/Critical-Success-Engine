// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { RunDevBuild } from "../BuildTools/ScriptsDevBuild";

it( "retains bounded output tails from a real child", async () => {
	const controller = new AbortController();
	const result = await RunDevBuild(
		process.execPath,
		[
			"-e",
			"process.stdout.write('x'.repeat(70000) + 'stdout-tail');"
				+ "process.stderr.write('y'.repeat(70000) + 'stderr-tail');"
				+ "process.exitCode = 3;",
		],
		{ cwd: tmpdir(), encoding: "utf8", signal: controller.signal },
	);
	expect( result.status ).toBe( 3 );
	expect( result.error ).toBeUndefined();
	expect( result.stdout ).toBe( "x".repeat( 65525 ) + "stdout-tail" );
	expect( result.stderr ).toBe( "y".repeat( 65525 ) + "stderr-tail" );
} );

it( "reports a genuine executable launch failure", async () => {
	const controller = new AbortController();
	const result = await RunDevBuild(
		join( tmpdir(), "cse-missing-" + randomUUID() ),
		[],
		{ cwd: tmpdir(), encoding: "utf8", signal: controller.signal },
	);
	expect( ( result.error as NodeJS.ErrnoException ).code ).toBe( "ENOENT" );
	expect( result.status ).not.toBe( 0 );
} );

it( "aborts a real child and resolves only after its close event", async () => {
	const controller = new AbortController();
	const pending = RunDevBuild(
		process.execPath,
		["-e", "setInterval(() => {}, 1000)"],
		{ cwd: tmpdir(), encoding: "utf8", signal: controller.signal },
	);
	controller.abort();
	const result = await pending;
	expect( result.error?.name ).toBe( "AbortError" );
	expect( result.status ).not.toBe( 0 );
} );
