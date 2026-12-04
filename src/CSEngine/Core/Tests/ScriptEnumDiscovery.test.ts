// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DiscoverScriptComponents } from "../BuildTools/ScriptComponentDiscovery";

it( "publishes constant enum choices and a proven default", () => {
	const directory = mkdtempSync( join( tmpdir(), "cse-enum-catalog-" ) );

	try {
		const file = join( directory, "Probe.ts" );

		writeFileSync( file, `
import { CComponent } from "@cse/core/Engine/Core/Component";
enum EMode { Idle = 10, Running = 20 }
enum ELabel { Ready = "ready", Done = "done" }
export class CProbe extends CComponent {
	// @Expose
	public Mode: EMode = EMode.Running;
	// @Expose
	public Label!: ELabel;
	public static Hidden: EMode;
}
` );
		const result = DiscoverScriptComponents( [file] );

		expect( result.Diagnostics ).toEqual( [] );
		expect( result.Components[0] ).toHaveProperty( "EnumFields", [
			{ Name: "Mode", Choices: [
				{ Name: "Idle", Value: 10 }, { Name: "Running", Value: 20 },
			], Default: 20 },
			{ Name: "Label", Choices: [
				{ Name: "Ready", Value: "ready" }, { Name: "Done", Value: "done" },
			] },
		] );
	} finally {
		rmSync( directory, { recursive: true, force: true } );
	}
} );
