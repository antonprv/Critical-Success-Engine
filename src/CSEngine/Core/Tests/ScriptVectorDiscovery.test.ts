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
	`;

	try {
		const ts = join( root, "Vectors.ts" );
		const js = join( root, "Vectors.js" );
		writeFileSync( ts, imports + `
			class FVec3 { X = 0; Y = 0; Z = 0; }
			export class CTyped extends CComponent {
				public Offset: EngineVector = new EngineVector();
				public Inferred = new EngineVector();
				public Lookalike = new FVec3();
				private Hidden = new EngineVector();
				public static Static = new EngineVector();
			}
		` );
		writeFileSync( js, imports + `
			export class CJavaScript extends CComponent {
				Direction = new EngineVector();
			}
		` );
		const result = DiscoverScriptComponents( [ts, js] );

		expect( result.Diagnostics ).toEqual( [] );
		expect( result.Components.find( entry => entry.Name === "CTyped" ) )
			.toHaveProperty( "VectorFields", ["Offset", "Inferred"] );
		expect( result.Components.find( entry => entry.Name === "CJavaScript" ) )
			.toHaveProperty( "VectorFields", ["Direction"] );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );
