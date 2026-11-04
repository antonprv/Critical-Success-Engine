// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import {
	parse,
	compileScript,
	compileTemplate,
	compileStyle,
	rewriteDefault,
} from "@vue/compiler-sfc";
import ts from "typescript";
import { ComponentFiles } from "./ProjectComponentFiles";

import type {
	ComponentBundle,
} from "../../Modules/Engine/UI/Source/Documents/ComponentBundle";
export type {
	ComponentBundle,
} from "../../Modules/Engine/UI/Source/Documents/ComponentBundle";

/**
 * Compiles the designer's copy, without bundling a second Vue runtime or
 * invoking project build hooks.
 */
export function CompileProjectComponents( project: string ): ComponentBundle {
	const root = join( project, "UIComponents" );
	const bundle: ComponentBundle = { Modules: {}, Styles: [], Entries: [] };
	const files = ComponentFiles( project );
	const mime: Record<string, string> = {
		".png": "image/png",
		".jpg": "image/jpeg",
		".jpeg": "image/jpeg",
		".svg": "image/svg+xml",
		".webp": "image/webp",
		".gif": "image/gif",
		".woff": "font/woff",
		".woff2": "font/woff2",
	};
	const asset = ( file: string ): string => {
		if ( !files.includes( file ) || !mime[extname( file )
			.toLowerCase()] ) {
			throw new Error(
				`Missing component asset: ${ relative( root, file ) }`,
			);
		}
		return `data:${ mime[extname( file ).toLowerCase()] };base64,${ readFileSync( file ).toString( "base64" ) }`;
	};
	const css = ( text: string, file: string ): string => text.replace(
		/url\(\s*(["']?)([^)'"\s]+)\1\s*\)/g,
		( original, _quote: string, url: string ) => (
			/^(?:data:|https?:|blob:|#|\/)/.test( url )
				? original
				: `url("${ asset( resolve( dirname( file ), url ) ) }")`
		),
	);

	for ( const file of files ) {
		const key = relative( root, file ).replaceAll( "\\", "/" );
		const extension = extname( file ).toLowerCase();

		if ( mime[extension] ) {
			continue;
		}
		if ( ![".vue", ".js", ".ts", ".json", ".css"].includes(
			extension,
		) ) {
			continue;
		}
		let source = readFileSync( file, "utf8" );

		if ( extension === ".vue" ) {
			const id = "data-v-cse-" + createHash( "sha256" ).update( key )
				.digest( "hex" )
				.slice( 0, 12 );
			const parsed = parse( source, { filename: file } );

			if ( parsed.errors.length ) {
				throw new Error( `${ key }: ${ String( parsed.errors[0] ) }` );
			}
			const descriptor = parsed.descriptor;

			if ( descriptor.script?.src
				|| descriptor.scriptSetup?.src
				|| descriptor.template?.src ) {
				throw new Error(
					`${ key }: external SFC blocks are not supported`,
				);
			}
			const script = descriptor.script || descriptor.scriptSetup
				? compileScript(
					descriptor,
					{ id, inlineTemplate: !!descriptor.scriptSetup },
				)
				: null;
			source = rewriteDefault(
				script?.content ?? "export default {}",
				"__component",
				["typescript"],
			);
			if ( descriptor.template && !descriptor.scriptSetup ) {
				const template = compileTemplate(
					{
						filename: file,
						source: descriptor.template.content,
						id,
						scoped: descriptor.styles.some( ( s ) => s.scoped ),
						transformAssetUrls: true,
					},
				);

				if ( template.errors.length ) {
					throw new Error(
						`${ key }: ${ String( template.errors[0] ) }`,
					);
				}
				source += "\n"
					+ template.code
					+ "\n__component.render = render;";
			}
			for ( const style of descriptor.styles ) {
				if ( style.src
					|| style.lang
					|| style.module ) {
					throw new Error(
						`${ key }: use inline CSS, optionally scoped`,
					);
				}
				const compiled = compileStyle(
					{
						source: style.content,
						filename: file,
						id,
						scoped: style.scoped === true,
					},
				);

				if ( compiled.errors.length ) {
					throw new Error(
						`${ key }: ${ String( compiled.errors[0] ) }`,
					);
				}
				bundle.Styles.push( css( compiled.code, file ) );
			}
			if ( descriptor.styles.some(
				( s ) => s.scoped,
			) ) {
				source += "\n__component.__scopeId "
					+ `= ${ JSON.stringify( id ) };`;
			}
			source += "\nexport default __component;";
			bundle.Entries.push( key );
		} else if ( extension
			=== ".json" ) {
			source =
				`export default ${ JSON.stringify( JSON.parse( source ) ) };`;
		}
		else if ( extension === ".css" ) {
			bundle.Styles.push( css( source, file ) );
			source = "export {};";
		}
		bundle.Modules[key] = ts.transpileModule(
			source,
			{
				fileName: key + ".ts",
				compilerOptions: {
					target: ts.ScriptTarget.ES2022,
					module: ts.ModuleKind.CommonJS,
					esModuleInterop: true,
				},
			},
		).outputText;
		for ( const match of bundle.Modules[key]!.matchAll(
			/require\(["']([^"']+)["']\)/g,
		) ) {
			const target = resolve( dirname( file ), match[1]! );

			if ( mime[extname( target )
				.toLowerCase()] ) {
				bundle.Modules[relative( root, target )
					.replaceAll(
						"\\",
						"/",
					)] =
					`Object.defineProperty(exports,"__esModule",{value:true});exports.default = ${ JSON.stringify( asset( target ) ) };`;
			}
		}
	}
	return bundle;
}
