// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";

const Cases = [
	[ "Engine/SdfProtocol.ts", "SdfImpact", "FSdfImpact", true ],
	[ "Engine/SdfProtocol.ts", "SdfBakeSource", "FSdfBakeSource", true ],
	[
		"Engine/SdfProtocol.ts",
		"SdfSceneDescriptor",
		"FSdfSceneDescriptor",
		true,
	],
	[
		"Engine/SdfProtocol.ts",
		"SdfRenderSettings",
		"FSdfRenderSettings",
		true,
	],
	[ "Engine/SdfProtocol.ts", "SdfQuery", "FSdfQuery", true ],
	[
		"Engine/SdfProtocol.ts",
		"SdfDistanceResult",
		"FSdfDistanceResult",
		true,
	],
	[ "Engine/SdfProtocol.ts", "SdfQueryResult", "FSdfQueryResult", true ],
	[ "Engine/SdfProtocol.ts", "ToSdfWorker", "FToSdfWorker", true ],
	[ "Engine/SdfProtocol.ts", "FromSdfWorker", "FFromSdfWorker", true ],
	[ "Engine/SdfProtocol.ts", "SdfToRender", "FSdfToRender", true ],
	[ "Engine/SdfProtocol.ts", "SdfRenderChunk", "FSdfRenderChunk", true ],
	[ "Engine/SdfProtocol.ts", "SdfPhysicsChunk", "FSdfPhysicsChunk", true ],
	[ "Engine/SdfProtocol.ts", "SdfDynamicState", "FSdfDynamicState", true ],
	[ "Engine/SdfProtocol.ts", "SdfAppliedState", "FSdfAppliedState", true ],
	[ "Engine/SdfProtocol.ts", "SdfToPhysics", "FSdfToPhysics", true ],
	[ "Engine/SdfProtocol.ts", "PhysicsToSdf", "FPhysicsToSdf", true ],
	[ "Engine/SdfProtocol.ts", "RenderToSdf", "FRenderToSdf", true ],
	[ "Engine/SdfVolumeData.ts", "SdfVolumeData", "FSdfVolumeData", true ],
	[ "Engine/SdfVolumeData.ts", "VolumeRegion", "FSdfVolumeRegion", true ],
	[ "Engine/SdfWorkerHost.ts", "SdfHostPorts", "ISdfHostPorts", true ],
	[ "Engine/SdfWorkerHost.ts", "SdfHostOptions", "FSdfHostOptions", true ],
	[ "Engine/SdfWorkerHost.ts", "Loaded", "FSdfLoadedState", false ],
	[ "Workers/MeshWorkerHost.ts", "ToMeshWorker", "FToSdfMeshWorker", true ],
	[ "Workers/MeshWorkerHost.ts", "FromMeshWorker", "FFromSdfMeshJob", true ],
	[
		"Workers/MeshWorkerHost.ts",
		"MeshWorkerReply",
		"FSdfMeshWorkerReply",
		true,
	],
	[
		"Workers/MeshWorkerHost.ts",
		"FromVolumeWorker",
		"FFromSdfVolumeWorker",
		true,
	],
	[
		"Workers/MeshWorkerHost.ts",
		"FromSdfMeshWorker",
		"FFromSdfMeshWorker",
		true,
	],
	[
		"Workers/MeshWorkerHost.ts",
		"VolumeWorkerReply",
		"FSdfVolumeWorkerReply",
		true,
	],
	[
		"Workers/SdfMeshWorkers.ts",
		"MeshWorkersOptions",
		"FSdfMeshWorkersOptions",
		true,
	],
	[ "Workers/SdfMeshWorkers.ts", "WorkerSlot", "FSdfWorkerSlot", false ],
	[ "Workers/SdfMeshWorkers.ts", "VolumeUpdate", "FSdfVolumeUpdate", false ],
] as const;

it.each( Cases )( "classifies %s: %s -> %s", (
	file, legacy, canonical, isPublic,
) => {
	const path = resolve( import.meta.dirname, "../Source", file );
	const source = ts.createSourceFile(
		path, readFileSync( path, "utf8" ), ts.ScriptTarget.Latest, true,
	);
	const declarations = source.statements.filter(
		node => ts.isInterfaceDeclaration( node )
			|| ts.isTypeAliasDeclaration( node ),
	);
	const declaration = declarations.find( c => c.name.text === canonical );
	const alias = declarations.find( c => c.name.text === legacy );

	expect( declaration ).toBeDefined();
	expect( declaration!.modifiers?.some(
		m => m.kind === ts.SyntaxKind.ExportKeyword,
	) ?? false ).toBe( isPublic );
	if ( isPublic ) {
		expect( alias && ts.isTypeAliasDeclaration( alias )
			&& alias.type.getText( source ) ).toBe( canonical );
		expect( alias?.modifiers?.some(
			m => m.kind === ts.SyntaxKind.ExportKeyword,
		) ).toBe( true );
	} else {
		expect( alias ).toBeUndefined();
	}
	expect( Reflect.has( Sdf, canonical ) ).toBe( false );
	expect( Reflect.has( Sdf, legacy ) ).toBe( false );
} );

it( "preserves the load wire envelope and scene descriptor", () => {
	const messages: unknown[] = [];
	const client = new Sdf.CSSdfClient( message => messages.push( message ) );
	const scene: Sdf.SdfSceneDescriptor = {
		Base: { Analytic: { Kind: "Ground", Height: 2 } },
		Start: [ 1, 2, 3 ],
		Layer: 4,
		Mask: 7,
	};

	client.Load( scene );
	expect( messages ).toEqual( [
		{ Type: "load", Epoch: 1, Scene: scene },
	] );
} );
