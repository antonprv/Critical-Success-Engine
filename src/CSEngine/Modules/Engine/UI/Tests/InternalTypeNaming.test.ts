// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

function ReadSource( path: string ): ts.SourceFile {
	const text = readFileSync( resolve( import.meta.dirname, "../Source", path ), "utf8" );
	const script = path.endsWith( ".vue" )
		? text.match( /<script\b[^>]*>([\s\S]*?)<\/script>/ )![1]!
		: text;
	return ts.createSourceFile( path, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS );
}

it.each( [
	["Core/ThemeMemory.ts", "Store", "IThemeStore"],
	["Documents/Graph.ts", "Control", "CSGraphControl"],
	["Documents/ProjectComponents.ts", "UiProp", "FProjectUiPropMetadata"],
	["Documents/ProjectComponents.ts", "ProjectVue", "IProjectVueComponent"],
	["Documents/UiDocument.ts", "Subscribable", "IUiSubscribable"],
	["Quasar/QuasarController.ts", "Instance", "IQuasarInstance"],
	["Quasar/QuasarRuntime.ts", "RuleFunction", "IQuasarRuleFunction"],
	["Quasar/QuasarServices.ts", "Q", "IQuasarServices"],
	["Quasar/QuasarServices.ts", "DialogChain", "IQuasarDialogChain"],
	["Runtime/EngineScreens.ts", "Scene", "FSceneMenuEntry"],
	["Runtime/UiHostBridge.ts", "Listen", "FUiEventSubscription"],
	["Runtime/UiHostModule.ts", "PageEngine", "IUiPageEngine"],
	["Skins/Skin.ts", "PartDefinition", "FSkinPartDefinition"],
	["Skins/SkinPresets.ts", "PanelLook", "FPanelLook"],
	["Components/WinSplit.vue", "Hideable", "IHideableControl"],
	["Gallery/Gallery.vue", "FileRow", "FGalleryFileRow"],
	["Gallery/QuasarGallery.vue", "State", "FQuasarGalleryState"],
	["Runtime/WinTouchOverlay.vue", "Item", "FTouchOverlayItem"],
	["Controls/DockEdges.ts", "Box", "FDockWindowBox"],
	["Controls/WindowController.ts", "Bounds", "FWindowBounds"],
	["Documents/Anchors.ts", "Axis", "FAnchorAxis"],
	["Runtime/ControlsScreen.ts", "Slot", "FControlBindingSlot"],
	["Runtime/ControlsScreen.ts", "Binding", "FControlBinding"],
	["Runtime/ControlsScreen.ts", "Row", "FControlBindingRow"],
	["Runtime/ControlsScreen.ts", "FromGame", "FControlsGameMessage"],
	["Runtime/SettingsScreen.ts", "SettingValue", "FSettingValue"],
	["Runtime/SettingsScreen.ts", "Setting", "FSettingsScreenDefinition"],
	["Runtime/TouchControls.ts", "TouchAction", "FTouchAction"],
	["Runtime/TouchControls.ts", "Snapshot", "FTouchBindingsSnapshot"],
	["Runtime/TouchControls.ts", "Layout", "FTouchControlLayout"],
] )( "%s: %s has the internal role name %s", ( path, old, canonical ) => {
	const source = ReadSource( path );
	const types = source.statements.filter(
		node => ts.isInterfaceDeclaration( node ) || ts.isTypeAliasDeclaration( node ),
	);
	const type = types.find( node => node.name.text === canonical );
	expect( type ).toBeDefined();
	expect( types.some( node => node.name.text === old ) ).toBe( false );
	expect( type!.modifiers?.some(
		modifier => modifier.kind === ts.SyntaxKind.ExportKeyword,
	) ?? false ).toBe( false );
} );

it( "preserves the Binding wire field and keyboard and gamepad keys", () => {
	const source = ReadSource( "Runtime/ControlsScreen.ts" );
	const types = source.statements.filter( ts.isTypeAliasDeclaration );
	const row = types.find( node => ["Row", "FControlBindingRow"].includes( node.name.text ) )!;
	const binding = types.find( node => ["Binding", "FControlBinding"].includes( node.name.text ) )!;
	expect( ( row.type as ts.TypeLiteralNode ).members.map( node => node.name?.getText( source ) ) )
		.toEqual( ["Map", "Name", "Label", "Category", "Binding"] );
	expect( ( binding.type as ts.TypeLiteralNode ).members.map( node => node.name?.getText( source ) ) )
		.toEqual( ["Keyboard", "Gamepad"] );
} );
