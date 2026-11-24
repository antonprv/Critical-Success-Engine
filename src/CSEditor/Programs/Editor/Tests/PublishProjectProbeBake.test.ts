/** @vitest-environment node */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { EncodeLightingTexture } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/EncodeLightingTexture.ts";
import { PublishProjectProbeBake } from "../Source/PublishProjectProbeBake.ts";

it( "publishes beside a Content map and rejects paths outside Content", async () => {
	const root = await mkdtemp( join( tmpdir(), "cse-project-probes-" ) );
	try {
		const hash = "a".repeat( 64 );
		const withoutField = {
			solver: "test", coverage: 1, quality: "Preview",
			hashes: { geometry: hash, materials: hash, lights: hash, uv: hash, settings: hash },
		} as const;
		const metadata = {
			...withoutField,
			probeField: { textureIndex: 0, size: [1, 1, 1], origin: [0, 0, 0],
				spacing: [1, 1, 1], band: 1, signedRange: 2 },
		} as const;
		const textures = [EncodeLightingTexture( 4, 1, new Uint8Array( 16 ) )];
		for ( const [map, options] of [
			["Other/hall.cselevelbin", metadata],
			["Content/hall.cselevel", metadata],
			["Content/hall.cselevelbin", withoutField],
		] as const ) {
			await expect( PublishProjectProbeBake( root, map, options, textures ) )
				.rejects.toThrow( "Expected a compiled Content map and a probe bake" );
		}
		await expect( PublishProjectProbeBake( root, "Content/../map.cselevelbin", metadata, textures ) )
			.rejects.toThrow( "Content directory" );
		const result = await PublishProjectProbeBake( root, "Content/hall.cselevelbin", metadata, textures );
		expect( JSON.parse( await readFile( join( root, "Content/hall.cselight" ), "utf8" ) ) ).toEqual( result );
		expect( await readFile( join( root, "Content", result.probeField!.path ) ) ).toEqual( Buffer.from( textures[0]! ) );
	} finally {
		await rm( root, { recursive: true, force: true } );
	}
} );
