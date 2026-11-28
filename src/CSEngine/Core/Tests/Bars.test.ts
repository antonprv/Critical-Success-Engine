// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { CHealth } from "../Source/Examples/HealthBar";
import { CSUiController } from "../Source/Workers/Ui/UiController";
import { Harness } from "./Harness";
import { EUiMsg, ERenderMsg } from "../Source/Workers/Common/CommonEnums";

describe( "HUD bars (guide 06)", () => {
	it( "script -> UiService -> message -> UiController state", async () => {
		const harness = new Harness( new SceneRegistry().Register( {
			id: "t", name: "T", description: "",
			entities: [Ent( "Hero", [Comp( CHealth, { Current: 40 } )] )],
		} ) );
		await harness.BootToScene();
		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 1 } );

		const bars = harness.UiMessages( EUiMsg.Bars ) as unknown as {
			bars: { id: string; label: string; value: number; }[];
		}[];
		expect( bars.at( -1 )?.bars )
			.toEqual( [{ id: "hp", label: "HP 40/100", value: 0.4 }] );

		const ui = new CSUiController( () => undefined, () => undefined );
		ui.OnGameLogicMessage(
			{ type: EUiMsg.Bars, bars: bars.at( -1 )!.bars },
		);
		expect( ui.State.hud.bars ).toHaveLength( 1 );
	} );
} );
