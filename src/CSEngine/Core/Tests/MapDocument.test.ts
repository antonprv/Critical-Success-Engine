import { Decode } from "@cse/datastream";
import { expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument";
import { ReadCompiledMapDocument } from
	"../Source/Engine/Scenes/CompiledMapDocument";
import { CompileMapFile } from
	"../../Modules/Editor/MapCompiler/Source/CompileMapFile";

const entityMap = {
	version: 1, id: "training", name: "Training room", description: "",
	coordinateVersion: 2,
	entities: [
		{ localEntityId: "group", name: "Group", components: [] },
		{ localEntityId: "prop", name: "Prop", components: [
			{ type: "Mesh", props: { Preset: "Box" } },
			{ type: "Material", props: { Color: [0.25, 0.5, 0.75] } },
		] },
	],
};

it(
	"publishes explicit entity maps and retains the last valid artifact",
	async () => {
		const directory = await mkdtemp( join( tmpdir(), "cse-entity-map-" ) );
		const input = join( directory, "training.csemap" );
		const output = join( directory, "training.csemapbin" );

		try {
			await writeFile( input, JSON.stringify( entityMap ) );
			await CompileMapFile( input, output );
			const compiled = await readFile( output );
			expect( Decode( compiled ) ).toEqual( entityMap );
			expect( ReadCompiledMapDocument( compiled ) ).toEqual( entityMap );

			await writeFile( input, JSON.stringify( {
				...entityMap,
				entities: [...entityMap.entities, entityMap.entities[0]],
			} ) );
			await expect( CompileMapFile( input, output ) ).rejects
				.toThrow( "ID \"group\"" );
			expect( await readFile( output ) ).toEqual( compiled );
			expect( ( await readdir( directory ) ).sort() )
				.toEqual( ["training.csemap", "training.csemapbin"] );
		} finally {
			await rm( directory, { recursive: true, force: true } );
		}
	},
);

it.each( [
	[null, "header"],
	[{ ...entityMap, version: 2 }, "header"],
	[{ ...entityMap, id: "" }, "header"],
	[{ ...entityMap, name: null }, "header"],
	[{ ...entityMap, description: 1 }, "header"],
	[{ ...entityMap, coordinateVersion: 3 }, "header"],
	[{ ...entityMap, entities: null }, "header"],
	[{ ...entityMap, gravity: [0, 0] }, "header"],
	[{ ...entityMap, clearColor: ["0", 0, 0] }, "header"],
	[{ ...entityMap, input: "" }, "header"],
	[{ ...entityMap, cursor: "invalid" }, "header"],
	[{ ...entityMap, entities: [null] }, "record"],
	[
		{
			...entityMap,
			entities: [{ localEntityId: "", name: "A", components: [] }],
		},
		"record",
	],
	[
		{
			...entityMap,
			entities: [{ localEntityId: "a", name: "", components: [] }],
		},
		"record",
	],
	[{ ...entityMap, entities: [{ localEntityId: "a", name: "A" }] }, "record"],
	[
		{
			...entityMap,
			entities: [{ ...entityMap.entities[0], coordinateVersion: 3 }],
		},
		"record",
	],
	[
		{
			...entityMap,
			entities: [{ ...entityMap.entities[0], position: false }],
		},
		"record",
	],
	[
		{
			...entityMap,
			entities: [{ ...entityMap.entities[0], rotation: [0, 0, 1] }],
		},
		"record",
	],
	[
		{ ...entityMap, entities: [{ ...entityMap.entities[0], tags: false }] },
		"record",
	],
	[
		{ ...entityMap, entities: [{ ...entityMap.entities[0], tags: [1] }] },
		"record",
	],
	[
		{
			...entityMap,
			entities: [{ ...entityMap.entities[0], components: [null] }],
		},
		"component",
	],
	[
		{
			...entityMap,
			entities: [
				{
					...entityMap.entities[0],
					components: [{ type: "", props: {} }],
				},
			],
		},
		"component",
	],
	[
		{
			...entityMap,
			entities: [
				{
					...entityMap.entities[0],
					components: [{ type: "Mesh", props: [] }],
				},
			],
		},
		"component",
	],
	[
		{
			...entityMap,
			entities: [
				{
					...entityMap.entities[0],
					components: [
						{ type: "Mesh", props: {}, coordinateVersion: 3 },
					],
				},
			],
		},
		"component",
	],
] )( "rejects malformed entity map values (%#)", ( value, message ) => {
	expect( () => ReadMapDocument( JSON.stringify( value ) ) )
		.toThrow( message );
} );

it(
	"accepts explicit optional scene and entity data and rejects unsafe "
		+ "payload keys",
	() => {
		const source = JSON.stringify( {
			...entityMap, coordinateVersion: 1, cursor: "locked",
			input: "Default",
			gravity: [0, 0, -20], clearColor: [0, 0.5, 1],
			entities: [
				{
					...entityMap.entities[0],
					position: [1, 2, 3],
					rotation: [0, 0, 0, 1],
					tags: ["tag"],
					components: [
						{ type: "Script", props: { state: [true, null] } },
					],
				},
			],
		} );
		expect( ReadMapDocument( source ) ).toEqual( JSON.parse( source ) );
		expect(
			ReadMapDocument(
				source.replace( "\"locked\"", "\"free\"" ),
			).cursor,
		)
			.toBe( "free" );
		expect(
			() => ReadMapDocument(
				source.replace( "\"state\"", "\"__proto__\"" ),
			),
		)
			.toThrow( "header" );
		expect( () => ReadMapDocument( source.replace( "true", "1e1000" ) ) )
			.toThrow( "header" );
	},
);
