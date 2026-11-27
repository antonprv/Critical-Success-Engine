import { PerfScenes } from "../../../Perf/PerfSuite/Source/Scenes/PerfScenes";
import { ReadProjectMaps } from "../BuildTools/ProjectMapAssets";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import {
	BouncingBallScene,
} from "../../../Templates/Blank/Source/Scenes/BouncingBallScene";
import {
	CoinHuntScene,
} from "../../../Templates/CoinHunt/Source/Scenes/CoinHuntScene";
import {
	CharacterTestScene,
} from "../../../Templates/FirstPerson/Source/Scenes/CharacterTestScene";
import {
	ThirdPersonScene,
} from "../../../Templates/ThirdPerson/Source/Scenes/ThirdPersonScene";
import {
	TopDownScene,
} from "../../../Templates/TopDown/Source/Scenes/TopDownScene";
import type { FSceneManifest } from "../Source/Engine/Core/EntityManifest";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { Quat } from "../Source/Engine/Math/Quat";
import { Vec3 } from "../Source/Engine/Math/Vec3";

it( "joins the FirstPerson ramp's collision surface to its deck", () => {
	const file = resolve(
		import.meta.dirname, "../../../Templates/FirstPerson",
		"Content/Maps/CharacterTest.csemap",
	);
	const map = ReadMapDocument( readFileSync( file, "utf8" ) );
	const [ramp, deck] = ["Ramp", "Deck"].map( name => (
		map.entities.find( entity => entity.name === name )!
	) );
	const sizeOf = ( entity: typeof ramp ) => (
		entity!.components.find( entry => entry.type === "StaticBody" )!
			.props["Shape"] as { size: [number, number, number]; }
	).size;
	const rampSize = sizeOf( ramp );
	const deckSize = sizeOf( deck );
	const edge = Quat.FromTuple( ramp!.rotation! )
		.Rotate( new Vec3( 0, rampSize[1] / 2, rampSize[2] / 2 ) )
		.Add( Vec3.FromTuple( ramp!.position! ) );
	const deckStart = deck!.position![1] - deckSize[1] / 2;
	const deckTop = deck!.position![2] + deckSize[2] / 2;

	expect( edge.Y ).toBeGreaterThanOrEqual( deckStart );
	expect( edge.Z ).toBeCloseTo( deckTop, 1 );
} );

const Cases: [string, string, FSceneManifest][] = [
	["Blank", "BouncingBall", BouncingBallScene],
	["FirstPerson", "CharacterTest", CharacterTestScene],
	["ThirdPerson", "ThirdPerson", ThirdPersonScene],
	["TopDown", "TopDown", TopDownScene],
	["CoinHunt", "CoinHunt", CoinHuntScene],
];

it.each( Cases )(
	"preserves the %s template manifest in its authored map",
	( template, mapName, scene ) => {
		const path = resolve(
			import.meta.dirname, "../../../Templates", template,
			"Content/Maps", `${ mapName }.csemap`,
		);
		const authored = ReadMapDocument( readFileSync( path, "utf8" ) );
		const registry = new SceneRegistry();

		for ( const entity of scene.entities ) {
			for ( const { type } of entity.components ) {
				registry.RegisterMapComponent( type.name, type );
				registry.RegisterMapComponent( type.name.replace( /^C(?=[A-Z])/, "" ), type );
			}
		}
		const expected = {
			...scene,
			entities: scene.entities.map( ( entity, index ) => ( {
				...entity,
				localEntityId: entity.localEntityId ?? `entity-${ index + 1 }`,
				components: entity.components.map( ( component ) => ( {
					...component, props: component.props ?? {},
				} ) ),
			} ) ),
		};

		expect( registry.ResolveMapManifest( authored ) ).toEqual( expected );
	},
);

it( "preserves the PerfSuite map catalog and scene data", () => {
	const root = resolve( import.meta.dirname, "../../../Perf/PerfSuite" );
	const maps = ReadProjectMaps( root, false );
	const registry = new SceneRegistry();

	expect( maps.map( ( map ) => map.asset.id ) )
		.toEqual( PerfScenes.map( ( scene ) => scene.id ) );
	for ( const [index, scene] of PerfScenes.entries() ) {
		for ( const entity of scene.entities ) {
			for ( const { type } of entity.components ) {
				registry.RegisterMapComponent( type.name, type );
				registry.RegisterMapComponent( type.name.replace( /^C(?=[A-Z])/, "" ), type );
			}
		}
		const authored = ReadMapDocument( readFileSync( maps[index]!.file, "utf8" ) );

		const expected = {
			...scene,
			entities: scene.entities.map( ( entity, index ) => ( {
				...entity,
				localEntityId: entity.localEntityId ?? `entity-${ index + 1 }`,
				components: entity.components.map( ( component ) => ( {
					...component, props: component.props ?? {},
				} ) ),
			} ) ),
		};
		// JSON represents both signs of zero identically.
		const Normalize = ( value: FSceneManifest ): unknown => JSON.parse(
			JSON.stringify( value, ( _, item ) => typeof item === "function"
				? item.name : item ),
		);

		expect( Normalize( registry.ResolveMapManifest( authored ) ) )
			.toEqual( Normalize( expected ) );
	}
} );
