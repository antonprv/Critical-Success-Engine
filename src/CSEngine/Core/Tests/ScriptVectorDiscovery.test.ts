// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DiscoverScriptComponents } from "../BuildTools/ScriptComponentDiscovery";

it( "identifies canonical engine vectors in TypeScript and JavaScript", () => {
	const root = mkdtempSync( join( tmpdir(), "cse-vector-discovery-" ) );
	const imports = `
		import { CComponent } from "@cse/core/Engine/Core/Component";
		import { FVec3 as EngineVector } from "@cse/core/Engine/Math/Vec3";
		import { FVec2 as EngineVector2 } from "@cse/core/Engine/Math/Vec2";
	`;

	try {
		const ts = join( root, "Vectors.ts" );
		const js = join( root, "Vectors.js" );
		writeFileSync( ts, imports + `
			class FVec3 { X = 0; Y = 0; Z = 0; }
			class FVec2 { X = 0; Y = 0; }
			export class CTyped extends CComponent {
				public Offset: EngineVector = new EngineVector();
				public Inferred = new EngineVector();
				public Lookalike = new FVec3();
				public Planar: EngineVector2 = new EngineVector2( -4, +2 );
				public InferredPlanar = new EngineVector2();
				public PlanarLookalike = new FVec2();
				public Computed = new EngineVector2( 1 + 2, 4 );
				public Factory: EngineVector2 =
					new ( class extends EngineVector2 {} )();
				private HiddenPlanar = new EngineVector2();
				private Hidden = new EngineVector();
				public static Static = new EngineVector();
			}
		` );
		writeFileSync( js, imports + `
			export class CJavaScript extends CComponent {
				Direction = new EngineVector( 3, -7 );
				Planar = new EngineVector2( 9 );
			}
		` );
		const result = DiscoverScriptComponents( [ts, js] );

		expect( result.Diagnostics ).toEqual( [] );
		expect( result.Components.find( entry => entry.Name === "CTyped" ) )
			.toHaveProperty( "VectorFields", ["Offset", "Inferred"] );
		expect( result.Components.find( entry => entry.Name === "CJavaScript" ) )
			.toHaveProperty( "VectorFields", ["Direction"] );
		expect( result.Components.find( entry => entry.Name === "CTyped" ) )
			.toHaveProperty( "Vector2Fields", [
				"Planar", "InferredPlanar", "Computed", "Factory",
			] );
		expect( result.Components.find( entry => entry.Name === "CJavaScript" ) )
			.toHaveProperty( "Vector2Fields", ["Planar"] );
		expect( result.Components.find( entry => entry.Name === "CTyped" ) )
			.toHaveProperty( "VectorDefaults", [
				{ Name: "Offset", Axes: { X: 0, Y: 0, Z: 0 } },
				{ Name: "Inferred", Axes: { X: 0, Y: 0, Z: 0 } },
				{ Name: "Planar", Axes: { X: -4, Y: 2 } },
				{ Name: "InferredPlanar", Axes: { X: 0, Y: 0 } },
			] );
		expect( result.Components.find( entry => entry.Name === "CJavaScript" ) )
			.toHaveProperty( "VectorDefaults", [
				{ Name: "Direction", Axes: { X: 3, Y: -7, Z: 0 } },
				{ Name: "Planar", Axes: { X: 9, Y: 0 } },
			] );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );
