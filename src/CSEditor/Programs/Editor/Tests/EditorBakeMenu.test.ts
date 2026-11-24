/** @vitest-environment node */
import { expect, it } from "vitest";
import { BuildEditorMenu } from "../Source/EditorMenu.ts";

it( "makes Bake and Cancel mutually exclusive for a saved bake document", () => {
	const state = {
		SaveDisabled: false, LightingAvailable: true, DesignerDisabled: true, HasSelection: false,
		CanUndo: false, CanRedo: false, CanPaste: false, Layout: "Default",
		Layouts: [{ Name: "Default" }], Panels: [{ Id: "scene", Label: "Scene", Visible: true }],
		Plugins: [{ Id: "tools", Label: "Tools", Enabled: false }], Themes: [{ Label: "Craft" }], Theme: 0,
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
	const defaults = BuildEditorMenu( state )[0]!.Items!;
	expect( defaults.find( item => item.Id === "bake-lighting" ) ).toMatchObject( { Disabled: true } );
	expect( defaults.find( item => item.Id === "continuous-lighting" ) ).toMatchObject( { Checked: false } );
	const enabled = BuildEditorMenu( { ...state, ContinuousLighting: true } )[0]!.Items!;
	expect( enabled.find( item => item.Id === "continuous-lighting" ) ).toMatchObject( { Checked: true } );
	const items = BuildEditorMenu( state ).flatMap( menu => menu.Items ?? [] );
	expect( items ).toEqual( expect.arrayContaining( [
		expect.objectContaining( { Id: "panel-scene", Checked: true } ),
		expect.objectContaining( { Id: "tool-plugin-tools", Disabled: true } ),
		expect.objectContaining( { Id: "theme-0", Checked: true } ),
	] ) );
} );
