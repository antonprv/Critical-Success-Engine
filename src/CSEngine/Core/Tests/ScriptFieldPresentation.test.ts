// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { DiscoverScriptComponents } from "../BuildTools/ScriptComponentDiscovery";

let root: string;
const Base = "import { CComponent as Base, Expose, InspectorDisplay, "
	+ "InspectorSlider } from \"@cse/core/Engine/Core/Component\";";

function Put( name: string, source: string ): string {
	const path = join( root, name );

	writeFileSync( path, source );
	return path;
}

beforeEach( () => {
	root = mkdtempSync( join( tmpdir(), "cse-script-presentation-" ) );
} );
afterEach( () => rmSync( root, { recursive: true, force: true } ) );

it( "records literal slider bounds and display hints for TS and JS fields", () => {
	const typed = Put( "Typed.ts", Base + `
		const minimum = 0;
		export class CTyped extends Base {
			@Expose
			@InspectorSlider(-2, +8)
			public Bounded = 3;
			@Expose
			@InspectorDisplay("Vector2")
			public Custom = { X: 1, Y: 2 };
			@Expose
			@InspectorSlider(minimum, 10)
			public Computed = 1;
			@Expose
			@InspectorSlider(4, 1)
			public Reversed = 2;
			@Expose
			@InspectorDisplay("Color")
			public Unknown = 1;
			@InspectorSlider(0, 1)
			public Hidden = 1;
		}
	` );
	const javascript = Put( "JavaScript.js", Base + `
		export class CJavaScript extends Base {
			@Expose
			@InspectorSlider(0, 10)
			speed = 4;
			@Expose
			@InspectorDisplay("Vector3")
			custom = { X: 0, Y: 1, Z: 2 };
		}
	` );
	const fake = Put( "Fake.ts", `
		import { CComponent as Base, Expose } from "@cse/core/Engine/Core/Component";
		function InspectorSlider(_minimum: number, _maximum: number) {
			return (_target: unknown, _key: string) => {};
		}
		function InspectorDisplay(_hint: string) {
			return (_target: unknown, _key: string) => {};
		}
		export class CFake extends Base {
			@Expose
			@InspectorSlider(0, 10)
			public Fake = 1;
			@Expose
			@InspectorDisplay("Vector2")
			public Hinted = 1;
		}
	` );
	const result = DiscoverScriptComponents( [typed, javascript, fake] );
	const typedEntry = result.Components.find( entry => entry.Name === "CTyped" );
	const scriptEntry = result.Components.find(
		entry => entry.Name === "CJavaScript",
	);

	expect( result.Diagnostics ).toEqual( [] );
	expect( typedEntry?.ExposedFields ).toEqual( [
		{ Name: "Bounded", Slider: { Minimum: -2, Maximum: 8 } },
		{ Name: "Custom", DisplayHint: "Vector2" },
		{ Name: "Computed" },
		{ Name: "Reversed" },
		{ Name: "Unknown" },
	] );
	expect( scriptEntry?.ExposedFields ).toEqual( [
		{ Name: "speed", Slider: { Minimum: 0, Maximum: 10 } },
		{ Name: "custom", DisplayHint: "Vector3" },
	] );
	expect( result.Components.find( entry => entry.Name === "CFake" )
		?.ExposedFields ).toEqual( [
		{ Name: "Fake" },
		{ Name: "Hinted" },
	] );
} );
