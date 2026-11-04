// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CompileProjectComponents } from "../BuildTools/ProjectComponents";
import {
	ComponentFiles,
	ProjectComponentImports,
	UsesProjectQuasar,
} from "../BuildTools/ProjectComponentFiles";

let project: string;
function Put( path: string, text: string ): void {
	writeFileSync( join( project, "UIComponents", path ), text );
}
beforeEach( () => {
	project = mkdtempSync( join( tmpdir(), "cse-sfc-" ) );
} );
afterEach( () => {
	rmSync( project, {recursive:true,force:true} );
} );
describe( "project component compilation", () => {
	it(
		"allows projects without components and skips hidden, linked and "
			+ "unrelated files",
		() => {
			expect( ComponentFiles( project ) ).toEqual( [] );
			expect( CompileProjectComponents( project ) )
				.toEqual( {Modules:{},Styles:[],Entries:[]} );
			mkdirSync( join( project,"UIComponents" ) );
			mkdirSync( join( project,"UIComponents","nested" ) );
			mkdirSync( join( project,"UIComponents","node_modules" ) );
			Put( ".hidden", "ignored" ); Put( "notes.md", "notes" );
			Put( "nested/Empty.vue", "<template><span/></template>" );
			symlinkSync(
				join( project,"UIComponents","nested" ),
				join( project,"UIComponents","linked" ),
				"junction",
			);
			expect( ComponentFiles( project ).length ).toBe( 2 );
			expect( CompileProjectComponents( project ).Entries )
				.toEqual( ["nested/Empty.vue"] );
			expect( ProjectComponentImports( project ) )
				.toContain( "\"nested/Empty.vue\": async () =>" );
			expect( UsesProjectQuasar( project ) ).toBe( false );
			Put( "quasar.ts", "import { QBtn } from 'quasar'; export {QBtn}" );
			expect( UsesProjectQuasar( project ) ).toBe( true );
			expect( ProjectComponentImports( project ) )
				.toContain( "Quasar: true" );
		},
	);

	it( "rejects a non-directory component root", () => {
		writeFileSync( join( project,"UIComponents" ), "file" );
		expect( () => ComponentFiles( project ) )
			.toThrow( "regular project directory" );
	} );

	it(
		"compiles setup, Options API, scoped CSS, helpers, JSON and referenced "
			+ "assets",
		() => {
			mkdirSync( join( project,"UIComponents" ) );
			Put(
				"setup.vue",
				"<script setup "
				+ "lang=\"ts\">defineOptions({ui:{name:\"Test\",category:\"Game\"}});const value:number=1</script><template><span>{{value}}</span></template><style scoped>span{color:red}</style>",
			);
			Put(
				"options.vue",
				"<script>export default {}</script><template><img "
				+ "src=\"./icon.svg\"/></template>",
			);
			Put( "icon.svg", "<svg/>" );
			Put( "helper.js", "export const a=1;" );
			Put( "value.json", "{\"a\":1}" );
			Put(
				"theme.css",
				".a{background:url('./icon.svg')}.b{background:url(https://example.test/a.png)}",
			);
			const result=CompileProjectComponents( project );
			expect( result.Entries ).toEqual( ["options.vue","setup.vue"] );
			expect( result.Modules["icon.svg"] )
				.toContain( "data:image/svg+xml;base64" );
			expect( result.Styles.join( "\n" ) ).toContain( "data-v-cse-" );
			expect( result.Styles.join( "\n" ) )
				.toContain( "https://example.test" );
		},
	);

	it.each( [
		["<template><div v-model=\"value\"/></template>", ""],
		["<template><div></template>", ""],
		[
			"<script src=\"./script.js\"/><template><span/></template>",
			"external SFC blocks",
		],
		["<template><div v-if=\"(\"/></template>", ""],
		[
			"<template><span/></template><style lang=\"scss\">a{}</style>",
			"inline CSS",
		],
		["<template><span/></template><style>a{</style>", ""],
		[
			"<template><img src=\"./missing.png\"/></template>",
			"Missing component asset",
		],
		[
			"<template><span/></template><style>a{background:url(../outside.svg)}</style>",
			"Missing component asset",
		],
	] )( "reports invalid component input", ( source, message ) => {
		mkdirSync( join( project,"UIComponents" ) ); Put( "Bad.vue",source );
		expect( () => CompileProjectComponents( project ) ).toThrow( message );
	} );
} );
