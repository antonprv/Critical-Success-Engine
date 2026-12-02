// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export interface FScriptComponentDeclaration {
	Name: string;
	File: string;
	Export: string;
	Text: string;
}

export interface FScriptComponentDiscovery {
	Components: FScriptComponentDeclaration[];
	Diagnostics: string[];
}

const Core = resolve( dirname( fileURLToPath( import.meta.url ) ), ".." );
const ComponentFile = resolve( Core, "Source/Engine/Core/Component.ts" );
function DerivesFrom( type: ts.Type, base: ts.Symbol ): boolean {
	// A Set's iterator visits newly added ancestors once, even in cycles.
	const ancestors = new Set( [type] );

	for ( const current of ancestors ) {
		for ( const parent of current.getBaseTypes() ?? [] ) {
			if ( parent.getSymbol() === base ) {
				return true;
			}
			ancestors.add( parent );
		}
	}
	return false;
}

/** Only value exports can be loaded by a generated runtime import. */
function IsValueExport( symbol: ts.Symbol ): boolean {
	return !symbol.declarations?.some(
		declaration => ts.isExportSpecifier( declaration ) && (
			declaration.isTypeOnly || declaration.parent.parent.isTypeOnly
		),
	);
}

/**
 * Shared compiler primitive. Callers provide the selected module source set;
 * dependencies are resolved for inheritance but never discovered implicitly.
 * No source is emitted, imported or evaluated by this analysis.
 */
export function DiscoverScriptComponents(
	files: readonly string[], configFile = resolve( Core, "tsconfig.json" ),
): FScriptComponentDiscovery {
	const result: FScriptComponentDiscovery = {
		Components: [], Diagnostics: [],
	};

	if ( files.length === 0 ) {
		return result;
	}
	const config = ts.readConfigFile( configFile, ts.sys.readFile );

	if ( config.error ) {
		throw new Error(
			ts.flattenDiagnosticMessageText( config.error.messageText, "\n" ),
		);
	}
	const settings = ts.convertCompilerOptionsFromJson(
		config.config.compilerOptions,
		dirname( configFile ),
	);

	if ( settings.errors.length ) {
		throw new Error(
			ts.flattenDiagnosticMessageText(
				settings.errors[0]!.messageText,
				"\n",
			),
		);
	}
	const options = { ...settings.options, allowJs: true, noEmit: true };
	const host = ts.createCompilerHost( options );
	const Canonical = ( file: string ): string => host.getCanonicalFileName(
		resolve( file ).replaceAll( "\\", "/" ),
	);
	const selected = new Map(
		files.map( file => [Canonical( file ), resolve( file )] ),
	);
	const program = ts.createProgram(
		[
			...selected.values(),
			ComponentFile,
			resolve( Core, "Source/Env.d.ts" ),
		],
		options, host,
	);
	const checker = program.getTypeChecker();
	const component = program.getSourceFile( ComponentFile )!;
	const engineExports = checker.getExportsOfModule(
		checker.getSymbolAtLocation( component )!,
	);
	const base = engineExports.find( symbol => symbol.name === "CComponent" )!;
	const constructor = checker.getTypeOfSymbolAtLocation(
		base,
		base.valueDeclaration!,
	);
	const seen = new Set<ts.Symbol>();

	for ( const file of selected.values() ) {
		const source = program.getSourceFile( file );

		if ( !source ) {
			result.Diagnostics.push( "Source could not be read: " + file );
			continue;
		}
		const diagnostics = [
			...program.getSyntacticDiagnostics( source ),
			...program.getSemanticDiagnostics( source ),
		];

		if ( diagnostics.length ) {
			result.Diagnostics.push( ...diagnostics.map( diagnostic => file
					+ ": "
					+ ts.flattenDiagnosticMessageText(
						diagnostic.messageText,
						"\n",
					),
			) );
			continue;
		}
		const module = checker.getSymbolAtLocation( source );

		if ( !module ) {
			continue;
		}
		const exports = checker.getExportsOfModule( module );

		for ( const exported of exports ) {
			if ( !IsValueExport( exported ) ) {
				continue;
			}
			const symbol = exported.flags & ts.SymbolFlags.Alias
				? checker.getAliasedSymbol( exported ) : exported;

			if ( seen.has( symbol ) ) {
				continue;
			}
			const declaration = symbol.valueDeclaration;

			if ( !declaration || !ts.isClassDeclaration( declaration )
				|| !declaration.name
				|| Canonical(
					declaration.getSourceFile().fileName,
				) !== Canonical( file ) ) {
				continue;
			}
			if ( ts.getCombinedModifierFlags(
				declaration,
			) & ( ts.ModifierFlags.Abstract | ts.ModifierFlags.Ambient ) ) {
				continue;
			}
			if ( !DerivesFrom(
				checker.getTypeAtLocation( declaration ),
				base,
			) ) {
				continue;
			}
			seen.add( symbol );
			const name = declaration.name.text;
			const type = checker.getTypeOfSymbolAtLocation(
				symbol,
				declaration,
			);
			const inaccessible = type.getConstructSignatures()
				.some( signature => {
					const declared = signature.declaration;

					return !!declared && ts.isConstructorDeclaration( declared )
					&& ( ts.getCombinedModifierFlags( declared )
						& ( ts.ModifierFlags.Private
							| ts.ModifierFlags.Protected ) ) !== 0;
				} );

			if ( declaration.typeParameters?.length || inaccessible
				|| !checker.isTypeAssignableTo( type, constructor ) ) {
				result.Diagnostics.push(
					file
						+ ": "
						+ name
						+ " is not a concrete parameterless component.",
				);
				continue;
			}
			const canonical = exports.find(
				item => item.name === name && IsValueExport( item )
				&& ( item.flags & ts.SymbolFlags.Alias
					? checker.getAliasedSymbol( item )
					: item ) === symbol,
			);
			result.Components.push( {
				Name: name, File: file, Export: ( canonical ?? exported ).name,
				Text: declaration.getText( source ),
			} );
		}
	}
	return result;
}
