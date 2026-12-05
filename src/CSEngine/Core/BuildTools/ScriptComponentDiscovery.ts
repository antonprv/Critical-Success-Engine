// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import type {
	FScriptEnumField,
	FScriptExposedField,
	FScriptVectorDefault,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus.ts";

export type { FScriptExposedField };

export interface FScriptComponentDeclaration {
	Name: string;
	File: string;
	Export: string;
	Text: string;
	EnumFields?: FScriptEnumField[];
	VectorFields?: string[];
	Vector2Fields?: string[];
	VectorDefaults?: FScriptVectorDefault[];
	ExposedFields?: FScriptExposedField[];
	DisplayName?: string;
	ScriptAliases?: string[];
	bRequiresTransform?: false;
	bOwnsPhysicsBody?: true;
	bAuthoredCollisionBody?: true;
	RenderOwnership?: "Mesh Renderer" | "Material";
}

export interface FScriptComponentDiscovery {
	Components: FScriptComponentDeclaration[];
	Diagnostics: string[];
}

const Core = resolve( dirname( fileURLToPath( import.meta.url ) ), ".." );
const ComponentFile = resolve( Core, "Source/Engine/Core/Component.ts" );
const ComponentNamesFile = resolve(
	Core,
	"Source/Engine/Core/ComponentNames.ts",
);
const PhysicsBodyFile = resolve(
	Core,
	"Source/Engine/Components/Physics/PhysicsBodies.ts",
);
const MeshRendererFile = resolve(
	Core,
	"Source/Engine/Components/MeshRenderer.ts",
);
const MaterialFile = resolve( Core, "Source/Engine/Components/Material.ts" );
const Vec3File = resolve( Core, "Source/Engine/Math/Vec3.ts" );
const Vec2File = resolve( Core, "Source/Engine/Math/Vec2.ts" );

function ClassDeclaration( type: ts.Type ): ts.ClassDeclaration | undefined {
	return type.getSymbol()?.declarations?.find(
		( declaration ): declaration is ts.ClassDeclaration => (
			ts.isClassDeclaration( declaration )
		),
	);
}

/** A Set's iterator visits newly added ancestors once, even in cycles. */
function* Ancestors( type: ts.Type ): IterableIterator<ts.Type> {
	const visited = new Set( [type] );

	for ( const current of visited ) {
		yield current;
		for ( const parent of current.getBaseTypes() ?? [] ) {
			visited.add( parent );
		}
	}
}

function HasAncestor(
	type: ts.Type, file: string, name: string,
	canonical: ( path: string ) => string,
): boolean {
	for ( const current of Ancestors( type ) ) {
		const declaration = ClassDeclaration( current );

		if ( declaration?.name?.text === name
			&& canonical( declaration.getSourceFile().fileName ) === canonical(
				file,
			) ) {
			return true;
		}
	}
	return false;
}

function RequiresTransformFalse(
	type: ts.Type, checker: ts.TypeChecker,
	canonical: ( file: string ) => string,
): boolean {
	for ( const current of Ancestors( type ) ) {
		const declaration = ClassDeclaration( current );

		if ( !declaration || !HasOnlyShowAsDecorators( declaration, checker, canonical ) ) {
			return false;
		}
		const members = declaration.members.filter(
			member => ts.canHaveModifiers( member )
			&& ts.getModifiers( member )?.some(
				modifier => modifier.kind === ts.SyntaxKind.StaticKeyword,
			),
		);

		if ( declaration.members.some( ts.isClassStaticBlockDeclaration )
			|| members.some( member => member.name
				&& ts.isComputedPropertyName( member.name ) ) ) {
			return false;
		}
		const properties = members.filter( member => member.name
			&& ( ts.isIdentifier( member.name )
				|| ts.isStringLiteral( member.name ) )
			&& member.name.text === "bRequiresTransform" );

		if ( properties.length ) {
			const property = properties[0]!;

			return properties.length === 1
			&& ts.isPropertyDeclaration( property )
				&& !ts.getDecorators( property )?.length
				&& property.initializer?.kind === ts.SyntaxKind.FalseKeyword;
		}
	}
	return false;
}

function ShowAsDecoratorValue(
	decorator: ts.Decorator, checker: ts.TypeChecker,
	canonical: ( file: string ) => string,
): string | undefined {
	let expression: ts.Expression = decorator.expression;

	while ( ts.isParenthesizedExpression( expression ) ) {
		expression = expression.expression;
	}

	if ( !ts.isCallExpression( expression ) ) {
		return undefined;
	}
	const symbol = checker.getSymbolAtLocation( expression.expression );

	if ( !symbol ) {
		return undefined;
	}
	const target = symbol.flags & ts.SymbolFlags.Alias
		? checker.getAliasedSymbol( symbol ) : symbol;

	if ( target.name !== "ShowAs" || !target.declarations?.some(
		item => canonical( item.getSourceFile().fileName )
			=== canonical( ComponentNamesFile ),
	) ) {
		return undefined;
	}
	const argument = expression.arguments[0];

	if ( !argument || !ts.isStringLiteralLike( argument ) ) {
		return undefined;
	}
	return argument.text.trim() || undefined;
}

function HasOnlyShowAsDecorators(
	declaration: ts.ClassDeclaration, checker: ts.TypeChecker,
	canonical: ( file: string ) => string,
): boolean {
	return ( ts.getDecorators( declaration ) ?? [] ).every(
		decorator => ShowAsDecoratorValue( decorator, checker, canonical ) !== undefined,
	);
}

function ShowAsName(
	declaration: ts.ClassDeclaration, checker: ts.TypeChecker,
	canonical: ( file: string ) => string,
): string | undefined {
	for ( const decorator of ts.getDecorators( declaration ) ?? [] ) {
		const value = ShowAsDecoratorValue( decorator, checker, canonical );

		if ( value ) {
			return value;
		}
	}
	return LegacyQuotedName( declaration, "ShowAs" );
}

/** Exact legacy comment. Prose that mentions the name does not count. */
function LegacyQuotedName(
	node: ts.Node, callee: "ExposeAs" | "ShowAs",
): string | undefined {
	const pattern = new RegExp(
		`^@${ callee }\\(\\s*(["'])([^"']+)\\1\\s*\\)$`,
	);

	for ( const body of LegacyCommentBodies( node ) ) {
		const name = pattern.exec( body )?.[2]?.trim();

		if ( name ) {
			return name;
		}
	}
	return undefined;
}

function LegacyCommentBodies( node: ts.Node ): string[] {
	const source = node.getSourceFile();
	const ranges = ts.getLeadingCommentRanges(
		source.text, node.getFullStart(),
	);

	if ( !ranges ) {
		return [];
	}
	const bodies: string[] = [];

	for ( let index = ranges.length - 1; index >= 0; index-- ) {
		const range = ranges[index]!;
		const text = source.text.slice( range.pos, range.end );
		const body = text.startsWith( "//" )
			? text.slice( 2 )
			: text.slice( 2, text.endsWith( "*/" ) ? -2 : undefined );

		bodies.push( body.trim() );
	}
	return bodies;
}

function ReadVectorDefault(
	initializer: ts.Expression | undefined, vector: ts.ClassDeclaration,
	dimensions: 2 | 3, checker: ts.TypeChecker,
): FScriptVectorDefault["Axes"] | undefined {
	if ( !initializer || !ts.isNewExpression( initializer ) || !vector.name ) {
		return undefined;
	}
	const symbol = checker.getSymbolAtLocation( initializer.expression );
	const target = symbol && symbol.flags & ts.SymbolFlags.Alias
		? checker.getAliasedSymbol( symbol ) : symbol;
	const args = initializer.arguments ?? [];

	if ( !target || target !== checker.getSymbolAtLocation( vector.name )
		|| args.length > dimensions ) {
		return undefined;
	}
	const values = args.map( argument => {
		if ( ts.isNumericLiteral( argument ) ) {
			return Number( argument.text );
		}
		if ( ts.isPrefixUnaryExpression( argument )
			&& ts.isNumericLiteral( argument.operand ) ) {
			if ( argument.operator === ts.SyntaxKind.MinusToken ) {
				return -Number( argument.operand.text );
			}
			if ( argument.operator === ts.SyntaxKind.PlusToken ) {
				return Number( argument.operand.text );
			}
		}
		return NaN;
	} );

	if ( !values.every( Number.isFinite ) ) {
		return undefined;
	}
	const [X = 0, Y = 0, Z = 0] = values;

	return dimensions === 2 ? { X, Y } : { X, Y, Z };
}

function ReadVectorFields(
	declaration: ts.ClassDeclaration, checker: ts.TypeChecker,
	canonical: ( file: string ) => string,
): Pick<
	FScriptComponentDeclaration,
	"VectorFields" | "Vector2Fields" | "VectorDefaults"
> {
	const planar: string[] = [];
	const spatial: string[] = [];
	const defaults: FScriptVectorDefault[] = [];
	const vec2File = canonical( Vec2File );
	const vec3File = canonical( Vec3File );

	for ( const member of declaration.members ) {
		if ( !ts.isPropertyDeclaration( member ) || !ts.isIdentifier( member.name )
			|| member.modifiers?.some( modifier => modifier.kind === ts.SyntaxKind.StaticKeyword
				|| modifier.kind === ts.SyntaxKind.PrivateKeyword
				|| modifier.kind === ts.SyntaxKind.ProtectedKeyword ) ) {
			continue;
		}
		const vector = ClassDeclaration( checker.getTypeAtLocation( member ) );

		if ( !vector?.name ) {
			continue;
		}
		const file = canonical( vector.getSourceFile().fileName );
		const dimensions = vector.name.text === "FVec2" && file === vec2File ? 2
			: vector.name.text === "FVec3" && file === vec3File ? 3 : undefined;

		if ( !dimensions ) {
			continue;
		}
		const name = member.name.text;
		const axes = ReadVectorDefault(
			member.initializer, vector, dimensions, checker,
		);
		const fields = dimensions === 2 ? planar : spatial;

		fields.push( name );
		if ( axes ) {
			defaults.push( { Name: name, Axes: axes } );
		}
	}
	return {
		...( spatial.length ? { VectorFields: spatial } : {} ),
		...( planar.length ? { Vector2Fields: planar } : {} ),
		...( defaults.length ? { VectorDefaults: defaults } : {} ),
	};
}

function ComponentNamesDecorator(
	expression: ts.Expression, checker: ts.TypeChecker,
	canonical: ( file: string ) => string,
): string | undefined {
	const symbol = checker.getSymbolAtLocation( expression );

	if ( !symbol ) {
		return undefined;
	}
	const target = symbol.flags & ts.SymbolFlags.Alias
		? checker.getAliasedSymbol( symbol ) : symbol;

	if ( !target.declarations?.some(
		item => canonical( item.getSourceFile().fileName )
			=== canonical( ComponentNamesFile ),
	) ) {
		return undefined;
	}
	return target.name;
}

function ReadFiniteLiteral( node: ts.Expression | undefined ): number | undefined {
	if ( !node ) {
		return undefined;
	}
	if ( ts.isNumericLiteral( node ) ) {
		const value = Number( node.text );

		return Number.isFinite( value ) ? value : undefined;
	}
	if ( ts.isPrefixUnaryExpression( node )
		&& ( node.operator === ts.SyntaxKind.MinusToken
			|| node.operator === ts.SyntaxKind.PlusToken )
		&& ts.isNumericLiteral( node.operand ) ) {
		const magnitude = Number( node.operand.text );

		if ( !Number.isFinite( magnitude ) ) {
			return undefined;
		}
		return node.operator === ts.SyntaxKind.MinusToken
			? -magnitude : magnitude;
	}
	return undefined;
}

/** First canonical instance decorator wins; local lookalikes do not count. */
function ReadExposedFields(
	declaration: ts.ClassDeclaration, checker: ts.TypeChecker,
	canonical: ( file: string ) => string,
): FScriptExposedField[] {
	const fields: FScriptExposedField[] = [];

	for ( const member of declaration.members ) {
		if ( !ts.isPropertyDeclaration( member )
			|| !ts.isIdentifier( member.name )
			|| member.modifiers?.some( modifier => (
				modifier.kind === ts.SyntaxKind.StaticKeyword
				|| modifier.kind === ts.SyntaxKind.PrivateKeyword
				|| modifier.kind === ts.SyntaxKind.ProtectedKeyword
			) ) ) {
			continue;
		}
		let exposed: FScriptExposedField | undefined;
		let slider: FScriptExposedField["Slider"];
		let sliderSeen = false;
		let hint: FScriptExposedField["DisplayHint"];
		let hintSeen = false;

		for ( const decorator of ts.getDecorators( member ) ?? [] ) {
			let expression: ts.Expression = decorator.expression;

			while ( ts.isParenthesizedExpression( expression ) ) {
				expression = expression.expression;
			}
			const call = ts.isCallExpression( expression )
				? expression : undefined;

			if ( call ) {
				expression = call.expression;
			}
			const kind = ComponentNamesDecorator(
				expression, checker, canonical,
			);
			const argument = call?.arguments[0];
			const exposedName = argument && ts.isStringLiteralLike( argument )
				? argument.text.trim() : "";

			if ( kind === "Expose" && !call && !exposed ) {
				exposed = { Name: member.name.text };
			} else if ( kind === "ExposeAs" && !exposed
				&& call?.arguments.length === 1 && exposedName ) {
				exposed = {
					Name: member.name.text, ExposedName: exposedName,
				};
			} else if ( kind === "InspectorSlider" && call ) {
				const minimum = ReadFiniteLiteral( call.arguments[0] );
				const maximum = ReadFiniteLiteral( call.arguments[1] );

				if ( sliderSeen ) {
					slider = undefined;
				} else {
					sliderSeen = true;
					if ( call.arguments.length === 2
						&& minimum !== undefined && maximum !== undefined
						&& minimum < maximum ) {
						slider = { Minimum: minimum, Maximum: maximum };
					}
				}
			} else if ( kind === "InspectorDisplay" && call ) {
				const named = argument && ts.isStringLiteralLike( argument )
					? argument.text : undefined;

				if ( hintSeen ) {
					hint = undefined;
				} else {
					hintSeen = true;
					if ( call.arguments.length === 1
						&& ( named === "Vector2" || named === "Vector3" ) ) {
						hint = named;
					}
				}
			}
		}
		if ( !exposed ) {
			for ( const body of LegacyCommentBodies( member ) ) {
				if ( body === "@Expose" ) {
					exposed = { Name: member.name.text };
					break;
				}
				const exposedName = /^@ExposeAs\(\s*(["'])([^"']+)\1\s*\)$/
					.exec( body )?.[2]?.trim();

				if ( exposedName ) {
					exposed = {
						Name: member.name.text, ExposedName: exposedName,
					};
					break;
				}
			}
		}
		if ( exposed ) {
			if ( slider ) {
				exposed.Slider = slider;
			}
			if ( hint ) {
				exposed.DisplayHint = hint;
			}
			fields.push( exposed );
		}
	}
	return fields;
}

function ReadJavaScriptEnumField(
	member: ts.PropertyDeclaration, checker: ts.TypeChecker,
): FScriptEnumField | undefined {
	const initializer = member.initializer;

	if ( !initializer || !ts.isPropertyAccessExpression( initializer ) || initializer.questionDotToken
		|| !ts.isIdentifier( initializer.expression ) || !ts.isIdentifier( member.name ) ) {
		return undefined;
	}

	const reference = checker.getSymbolAtLocation( initializer.expression );
	const symbol = reference && ( reference.flags & ts.SymbolFlags.Alias
		? checker.getAliasedSymbol( reference ) : reference );
	const variable = symbol?.valueDeclaration;

	if ( !variable || !ts.isVariableDeclaration( variable ) || !ts.isVariableDeclarationList( variable.parent )
		|| !( variable.parent.flags & ts.NodeFlags.Const ) || !ts.isVariableStatement( variable.parent.parent )
		|| !ts.getJSDocTags( variable.parent.parent ).some( ts.isJSDocEnumTag )
		|| !variable.initializer || !ts.isObjectLiteralExpression( variable.initializer )
		|| variable.initializer.properties.length > 4096 ) {
		return undefined;
	}

	const choices: FScriptEnumField["Choices"][number][] = [];
	const names = new Set<string>();

	for ( const property of variable.initializer.properties ) {
		if ( !ts.isPropertyAssignment( property )
			|| ( !ts.isIdentifier( property.name ) && !ts.isStringLiteral( property.name ) )
			|| property.name.text === "__proto__" || names.has( property.name.text ) ) {
			return undefined;
		}

		const literal = property.initializer;
		const value = ts.isStringLiteral( literal ) ? literal.text
			: ts.isNumericLiteral( literal ) ? Number( literal.text )
				: ts.isPrefixUnaryExpression( literal ) && literal.operator === ts.SyntaxKind.MinusToken
					&& ts.isNumericLiteral( literal.operand ) ? -Number( literal.operand.text ) : undefined;

		if ( value === undefined || ( typeof value === "number" && !Number.isFinite( value ) ) ) {
			return undefined;
		}

		names.add( property.name.text );
		choices.push( { Name: property.name.text, Value: value } );
	}

	const selected = choices.find( choice => choice.Name === initializer.name.text );

	return selected && { Name: member.name.text, Choices: choices, Default: selected.Value };
}

function ReadEnumFields(
	declaration: ts.ClassDeclaration, checker: ts.TypeChecker,
): FScriptEnumField[] {
	const fields: FScriptEnumField[] = [];

	for ( const member of declaration.members ) {
		if ( !ts.isPropertyDeclaration( member )
			|| !ts.isIdentifier( member.name )
			|| member.modifiers?.some( modifier => modifier.kind === ts.SyntaxKind.StaticKeyword
				|| modifier.kind === ts.SyntaxKind.PrivateKeyword
				|| modifier.kind === ts.SyntaxKind.ProtectedKeyword ) ) {
			continue;
		}

		if ( /\.[cm]?jsx?$/i.test( member.getSourceFile().fileName ) ) {
			const field = ReadJavaScriptEnumField( member, checker );

			if ( field ) {
				fields.push( field );
			}
			continue;
		}

		if ( !member.type || !ts.isTypeReferenceNode( member.type ) ) {
			continue;
		}

		const reference = checker.getSymbolAtLocation( member.type.typeName );
		const symbol = reference && ( reference.flags & ts.SymbolFlags.Alias
			? checker.getAliasedSymbol( reference ) : reference );
		const declarations = symbol?.declarations?.filter( ts.isEnumDeclaration );
		const enumType = declarations?.[0];

		if ( !enumType || declarations?.length !== 1
			|| !enumType.members.length || enumType.members.length > 4096 ) {
			continue;
		}

		const choices = enumType.members.flatMap( option => {
			const value = checker.getConstantValue( option );

			return ( typeof value === "string" || Number.isFinite( value ) )
				&& value !== undefined
				&& ( ts.isIdentifier( option.name )
					|| ts.isStringLiteral( option.name ) )
				? [{ Name: option.name.text, Value: value }] : [];
		} );

		if ( choices.length !== enumType.members.length ) {
			continue;
		}

		const initializer = member.initializer;
		const selected = initializer
			&& ts.isPropertyAccessExpression( initializer )
			&& ( ts.isIdentifier( initializer.expression )
				|| ts.isPropertyAccessExpression( initializer.expression ) )
			? checker.getSymbolAtLocation( initializer.name )?.valueDeclaration
			: undefined;
		const value = selected && ts.isEnumMember( selected )
			&& selected.parent === enumType
			? checker.getConstantValue( selected ) : undefined;

		fields.push( { Name: member.name.text, Choices: choices,
			...( value === undefined ? {} : { Default: value } ),
		} );
	}

	return fields;
}

function DerivesFrom( type: ts.Type, base: ts.Symbol ): boolean {
	const ancestors = Ancestors( type );
	ancestors.next(); // The class itself is not its ancestor.

	for ( const parent of ancestors ) {
		if ( parent.getSymbol() === base ) {
			return true;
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
		[...new Set( [
			...selected.values(),
			ComponentFile,
			resolve( Core, "Source/Env.d.ts" ),
		] )],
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
			const exportedAliases = exports.filter(
				item => item.name !== name && item.name !== "default"
					&& /^[A-Za-z_$][A-Za-z0-9_$]*$/.test( item.name )
					&& IsValueExport( item )
					&& ( item.flags & ts.SymbolFlags.Alias
						? checker.getAliasedSymbol( item )
						: item ) === symbol,
			).map( item => item.name );
			const canonical = exports.find(
				item => item.name === name && IsValueExport( item )
				&& ( item.flags & ts.SymbolFlags.Alias
					? checker.getAliasedSymbol( item )
					: item ) === symbol,
			);
			const componentType = checker.getTypeAtLocation( declaration );
			const ownsPhysicsBody = HasAncestor(
				componentType,
				PhysicsBodyFile,
				"CPhysicsBody",
				Canonical,
			);
			const ownsMeshRenderer = HasAncestor(
				componentType,
				MeshRendererFile,
				"CMeshRenderer",
				Canonical,
			);
			const authoredCollisionBody = ownsPhysicsBody && HasAncestor(
				componentType,
				PhysicsBodyFile,
				"CAuthoredPhysicsBody",
				Canonical,
			);
			const ownsMaterial = HasAncestor(
				componentType,
				MaterialFile,
				"CMaterial",
				Canonical,
			);
			const displayName = ShowAsName( declaration, checker, Canonical );
			const enumFields = ReadEnumFields( declaration, checker );
			const vectorFields = ReadVectorFields( declaration, checker, Canonical );
			const exposedFields = ReadExposedFields(
				declaration, checker, Canonical,
			);
			result.Components.push( {
				Name: name, File: file, Export: ( canonical ?? exported ).name,
				Text: declaration.getText( source ),
				...( enumFields.length ? { EnumFields: enumFields } : {} ),
				...vectorFields,
				...( exposedFields.length
					? { ExposedFields: exposedFields }
					: {} ),
				...( displayName ? { DisplayName: displayName } : {} ),
				...( exportedAliases.length
					? { ScriptAliases: exportedAliases }
					: {} ),
				...( RequiresTransformFalse( componentType, checker, Canonical )
					? { bRequiresTransform: false as const }
					: {} ),
				...( ownsPhysicsBody
					? { bOwnsPhysicsBody: true as const }
					: {} ),
				...( authoredCollisionBody
					? { bAuthoredCollisionBody: true as const }
					: {} ),
				...( ownsMeshRenderer
					? { RenderOwnership: "Mesh Renderer" as const }
					: ownsMaterial ? { RenderOwnership: "Material" as const }
						: {} ),
			} );
		}
	}
	return result;
}
