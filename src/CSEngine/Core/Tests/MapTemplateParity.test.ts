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
