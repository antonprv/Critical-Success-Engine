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

it( "publishes JS enum literals without evaluating computed choices", () => {
	const directory = mkdtempSync( join( tmpdir(), "cse-js-enum-catalog-" ) );
	try {
		const file = join( directory, "Probe.js" );
		writeFileSync( file, `
import { CComponent } from "@cse/core/Engine/Core/Component";
/** @enum {number|string} */
const Mode = { Idle: -10, Numeric: 20, Text: "20" };
/** @enum {number} */
const Computed = { Value: Math.random() };
const Plain = { Value: 1 };
export class CProbe extends CComponent {
	// @Expose
	Mode = Mode.Idle;
	// @Expose
	Invalid = Computed.Value;
	// @Expose
	Ordinary = Plain.Value;
}
` );
		const result = DiscoverScriptComponents( [file] );
		expect( result.Diagnostics ).toEqual( [] );
		expect( result.Components[0]?.EnumFields ).toEqual( [{
			Name: "Mode", Default: -10, Choices: [
				{ Name: "Idle", Value: -10 }, { Name: "Numeric", Value: 20 }, { Name: "Text", Value: "20" },
			],
		}] );
	} finally {
		rmSync( directory, { recursive: true, force: true } );
	}
} );
