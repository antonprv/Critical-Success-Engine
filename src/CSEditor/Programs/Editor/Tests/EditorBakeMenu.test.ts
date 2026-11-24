/** @vitest-environment node */
import { expect, it } from "vitest";
import { BuildEditorMenu } from "../Source/EditorMenu.ts";

it( "makes Bake and Cancel mutually exclusive for a saved bake document", () => {
	const state = {
		SaveDisabled: false, LightingAvailable: true, DesignerDisabled: true, HasSelection: false,
		CanUndo: false, CanRedo: false, CanPaste: false, Layout: "Default",
		Layouts: [], Panels: [], Plugins: [], Themes: [], Theme: 0,
	};
	const disabled = ( BakeDisabled: boolean, BakeRunning: boolean ) =>
		BuildEditorMenu( { ...state, BakeDisabled, BakeRunning } )[0]!.Items!
			.filter( item => ["bake-lighting", "cancel-lighting"].includes( item.Id ) )
			.map( item => item.Disabled );
	expect( disabled( true, false ) ).toEqual( [true, true] );
	expect( disabled( false, false ) ).toEqual( [false, true] );
	expect( disabled( true, true ) ).toEqual( [true, false] );
	const withoutLighting = BuildEditorMenu( { ...state, LightingAvailable: false } )[0]!.Items!;
	expect( withoutLighting.filter( item => item.Id.endsWith( "lighting" ) ) ).toEqual( [] );
} );
