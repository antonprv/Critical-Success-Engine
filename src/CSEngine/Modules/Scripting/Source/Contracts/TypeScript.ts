// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSContractModel } from "./Check.ts";
import {
	IsFast, QualifiedName,
	type FContractFile, type FContractDeclaration,
	type FContractField,
	type FContractMethod, type FContractTypeRef,
} from "./Syntax.ts";

// The TypeScript side of a .contract file: interfaces, enums, a Contract for
// DI per contract, and how values cross to C# (field by field into the shared
// slots).

/** Where the generated code finds the engine. */
export const TypeScriptImports = {
	Di: "@cse/di",
	Scripting: "@cse/scripting",
	Vec3: "@cse/core/Engine/Math/Vec3",
	Quat: "@cse/core/Engine/Math/Quat",
};

/** "Contracts/Score.contract" -> "Contracts/Score.contract.ts". */
export const TypeScriptPath = ( path: string ): string => `${ path }.ts`;

const Header = [
	"// Generated from a .contract file by the engine (Contracts/Compile.ts).",
	"// Do not edit: it is rewritten whenever the .contract file changes.",
	"",
];

function Doc( text: string, indent: string ): string[] {
	if ( text === "" ) {
		return [];
	}
	const lines = text.split( "\n" );

	return lines.length === 1
		? [`${ indent }/** ${ lines[0] } */`]
		: [
			`${ indent }/**`,
			...lines.map( ( line ) => `${ indent } * ${ line }`.trimEnd() ),
			`${ indent } */`,
		];
}

/** The module path from one generated file to another. */
function Relative( from: string, to: string ): string {
	const a = from.split( "/" ).slice( 0, -1 );
	const b = to.split( "/" );
	let common = 0;

	while ( common < a.length && common < b.length - 1
		&& a[common] === b[common] ) {
		common++;
	}
	const up = a.slice( common ).map( () => ".." );
	const path = [...up, ...b.slice( common )].join( "/" );

	// with its extension: "./Geometry.contract" would be the .contract file
	return `${ up.length === 0 ? `./${ path }` : path }.ts`;
}

class CSTypeScriptContractWriter {
	public readonly Lines: string[] = [];

	/** Names used from other files: module -> names (and type-only ones). */
	private readonly _imports = new Map<string, Map<string, boolean>>();

	public constructor(
		private readonly _model: CSContractModel,
		private readonly _file: FContractFile,
	) {
	}

	public Import( module: string, name: string, typeOnly = false ): void {
		const names = this._imports.get( module ) ?? new Map<string, boolean>();
		names.set( name, ( names.get( name ) ?? true ) && typeOnly );
		this._imports.set( module, names );
	}

	public ImportLines(): string[] {
		return [...this._imports].map( ( [module, names] ) => {
			const list = [...names].map(
				( [name, typeOnly] ) => ( typeOnly ? `type ${ name }` : name ),
			).sort( ( x, y ) => x.replace( "type ", "" ).localeCompare(
				y.replace( "type ", "" ),
			) );

			return `import { ${ list.join( ", " ) } } from "${ module }";`;
		} );
	}

	/** A named type: imported when another file declares it. */
	public Named( name: string, typeOnly: boolean ): FContractDeclaration {
		const found = this._model.Resolve( this._file, name )!;

		if ( found.File !== this._file ) {
			const module = Relative(
				this._file.Path,
				found.File.Path,
			);
			this.Import( module, name, typeOnly );
		}
		return found.Declaration;
	}

	/**
	 * A struct's ...Wire (imported when another file declares it); false for an
	 * enum.
	 */
	private WireInternal( name: string ): boolean {
		const found = this._model.Resolve( this._file, name )!;

		if ( found.Declaration.Kind !== "struct" ) {
			return false;
		}
		if ( found.File !== this._file ) {
			this.Import(
				Relative( this._file.Path, found.File.Path ),
				`${ name }Wire`,
			);
		}
		return true;
	}

	public Type( type: FContractTypeRef ): string {
		let text: string;

		switch ( type.Kind ) {
			case "array": {
				const element = this.Type( type.Element );
				text = type.Element.Nullable
					? `( ${ element } )[]`
					: `${ element }[]`;
				break;
			}
			case "named":
				this.Named( type.Name, true );
				text = type.Name;
				break;
			default:
				text = {
					bool: "boolean", int: "number", float: "number",
					double: "number", string: "string", bytes: "Uint8Array",
					vec3: "Vec3", quat: "Quat",
				}[type.Name];
				if ( type.Name === "vec3" || type.Name === "quat" ) {
					this.Import(
						type.Name === "vec3"
							? TypeScriptImports.Vec3
							: TypeScriptImports.Quat,
						text,
						true,
					);
				}
		}
		return type.Nullable ? `${ text } | null` : text;
	}

	/**
	 * Statements writing `value` with the SlotWriter `w` (the fields in
	 * order, no tags: SlotCodec.ts).
	 */
	public Write(
		type: FContractTypeRef,
		value: string,
		w: string,
		depth = 0,
	): string[] {
		if ( type.Nullable ) {
			return [
				`if ( ${ w }.Present( ${ value } ) ) {`,
				...this.Write(
					{ ...type, Nullable: false } as FContractTypeRef,
					`${ value }!`,
					w,
					depth,
				).map( ( line ) => `\t${ line }` ),
				"}",
			];
		}
		switch ( type.Kind ) {
			case "array": {
				const item = `x${ depth }_`;

				return [
					`${ w }.Number( ${ value }.length );`,
					`for ( const ${ item } of ${ value } ) {`,
					...this.Write( type.Element, item, w, depth + 1 )
						.map( ( line ) => `\t${ line }` ),
					"}",
				];
			}
			case "named":
				return [
					this.WireInternal( type.Name )
						? `${ type.Name }Wire.Write( ${ w }, ${ value } );`
						: `${ w }.Number( ${ value } );`,
				];
			default:
				return [
					`${ w }.${ {
						bool: "Bool", int: "Number", float: "Number",
						double: "Number", string: "String", bytes: "Blob",
						vec3: "Vec3", quat: "Quat",
					}[type.Name] }( ${ value } );`,
				];
		}
	}

	/** An expression reading the type with the SlotReader `r`. */
	public Read( type: FContractTypeRef, r: string, depth = 0 ): string {
		const plain = this.ReadPlainInternal( type, r, depth );

		return type.Nullable ? `( ${ r }.Bool() ? ${ plain } : null )` : plain;
	}

	private ReadPlainInternal(
		type: FContractTypeRef,
		r: string,
		depth: number,
	): string {
		switch ( type.Kind ) {
			case "array":
				return `${ r }.Array( () => ${
					this.Read( type.Element, r, depth + 1 ) } )`;
			case "named":
				return this.WireInternal( type.Name )
					? `${ type.Name }Wire.Read( ${ r } )`
					: `${ r }.Number() as ${
						this.Type( { ...type, Nullable: false } ) }`;
			default:
				if ( type.Name === "vec3" || type.Name === "quat" ) {
					const name = type.Name === "vec3" ? "Vec3" : "Quat";
					const count = name === "Vec3" ? 3 : 4;

					this.Import(
						name === "Vec3"
							? TypeScriptImports.Vec3
							: TypeScriptImports.Quat,
						name,
					);
					return `new ${ name }( ${ Array.from(
						{ length: count },
						() => `${ r }.Number()`,
					).join( ", " ) } )`;
				}
				return `${ r }.${ {
					bool: "Bool", int: "Number", float: "Number",
					double: "Number", string: "String", bytes: "Blob",
				}[type.Name] }()`;
		}
	}
}

/** "( a, b )", or "()" for none. */
function Params( items: string[] ): string {
	return items.length === 0 ? "()" : `( ${ items.join( ", " ) } )`;
}

function Struct(
	writer: CSTypeScriptContractWriter,
	name: string,
	fields: FContractField[],
): string[] {
	writer.Import( TypeScriptImports.Scripting, "SlotReader", true );
	writer.Import( TypeScriptImports.Scripting, "SlotWriter", true );

	return [
		`/** How a ${ name } crosses to C#: its fields in order. */`,
		`export const ${ name }Wire = {`,
		`\tWrite: ( w: SlotWriter, value: ${ name } ): void => {`,
		...fields.flatMap(
			( field ) => writer.Write(
				field.Type,
				`value.${ field.Name }`,
				"w",
			),
		).map( ( line ) => `\t\t${ line }` ),
		"\t},",
		`\tRead: ( r: SlotReader ): ${ name } => ( {`,
		...fields.map(
			( field ) => (
				`\t\t${ field.Name }: ${ writer.Read( field.Type, "r" ) },`
			),
		),
		"\t} ),",
		"};",
	];
}

/** The TypeScript of one checked file. */
/**
 * A fast call of a method (its arguments as numbers, booleans as 0 or 1),
 * its result as its type.
 */
function FastCall( method: FContractMethod, index: number ): string {
	const args = method.Params.map( ( p ) => (
		IsBool( p.Type ) ? `, ${ p.Name } ? 1 : 0` : `, ${ p.Name }`
	) );
	const call = `fast_.Call( ${ index }, ${ method.Params.length }${
		args.join( "" ) } )`;

	return method.Returns && IsBool( method.Returns )
		? `${ call } !== 0`
		: call;
}

function IsBool( type: FContractTypeRef ): boolean {
	return type.Kind === "primitive" && type.Name === "bool";
}

/** Runs C#'s fast calls: the methods of numbers alone. */
function FastDispatch( methods: FContractMethod[] ): string[] {
	return [
		"\tDispatchFast: ( target_, method_, n_, at_ ) => {",
		"\t\tswitch ( method_ ) {",
		...methods.flatMap( ( method, index ) => {
			if ( !IsFast( method ) ) {
				return [];
			}
			const args = method.Params.map( ( p, i ) => {
				const value = `n_[at_${ i > 0 ? ` + ${ i }` : "" }]!`;

				return IsBool( p.Type ) ? `${ value } !== 0` : value;
			} );
			const call = `target_.${ method.Name }${ Params( args ) }`;

			if ( !method.Returns ) {
				return [`\t\t\tcase ${ index }: ${ call }; return 0;`];
			}
			return [
				`\t\t\tcase ${ index }: return ${
					IsBool( method.Returns ) ? `${ call } ? 1 : 0` : call };`,
			];
		} ),
		"\t\t\tdefault: return undefined;",
		"\t\t}",
		"\t},",
	];
}

export function GenerateTypeScript(
	model: CSContractModel,
	file: FContractFile,
): string {
	const writer = new CSTypeScriptContractWriter( model, file );
	const body: string[] = [];

	for ( const declaration of file.Declarations ) {
		body.push( "", ...Doc( declaration.Doc, "" ) );
		switch ( declaration.Kind ) {
			case "enum":
				body.push(
					`export const enum ${ declaration.Name } {`,
					...declaration.Members.flatMap( ( member ) => [
						...Doc( member.Doc, "\t" ),
						`\t${ member.Name } = ${ member.Value },`,
					] ),
					"}",
				);
				break;
			case "struct":
				body.push(
					`export interface ${ declaration.Name } {`,
					...declaration.Fields.flatMap( ( field ) => [
						...Doc( field.Doc, "\t" ),
						`\t${ field.Name }: ${ writer.Type( field.Type ) };`,
					] ),
					"}",
					"",
					...Struct( writer, declaration.Name, declaration.Fields ),
				);
				break;
			default: {
				const name = declaration.Name;
				const methods = declaration.Methods;
				const signature = (
					method: typeof methods[number],
				): string => `${ Params( method.Params.map(
					( p ) => `${ p.Name }: ${ writer.Type( p.Type ) }`,
				) ) }: ${
					method.Returns ? writer.Type( method.Returns ) : "void" }`;

				writer.Import( TypeScriptImports.Di, "Contract" );
				writer.Import(
					TypeScriptImports.Scripting,
					"RegisterContract",
				);
				body.push(
					`export interface ${ name } {`,
					...methods.flatMap( ( method ) => [
						...Doc( method.Doc, "\t" ),
						`\t${ method.Name }${ signature( method ) };`,
					] ),
					"}",
					"",
					`export const ${ name } = Contract<${ name }>( "${
						QualifiedName( file, name ) }" );`,
					"",
					`RegisterContract( ${ name }, {`,
					"\tProxy: ( call_, fast_ ) => ( {",
					...methods.flatMap( ( method, index ) => {
						const fast = IsFast( method )
							? FastCall( method, index )
							: null;
						const args = method.Params.flatMap(
							( p ) => writer.Write( p.Type, p.Name, "w_" ),
						);

						return [
							`\t\t${ method.Name }: ${ signature( method ) } => `
								+ "{",
							...( fast
								? [
									"\t\t\tif ( fast_ ) {",
									method.Returns
										? `\t\t\t\treturn ${ fast };`
										: `\t\t\t\t${ fast };\n\t\t\t\treturn;`,
									"\t\t\t}",
								]
								: [] ),
							args.length > 0
								? `\t\t\tconst w_ = call_.Begin( ${ index } );`
								: `\t\t\tcall_.Begin( ${ index } );`,
							...args.map( ( line ) => `\t\t\t${ line }` ),
							...( method.Returns
								? [
									"\t\t\tconst r_ = call_.Call();",
									`\t\t\treturn ${
										writer.Read( method.Returns, "r_" ) };`,
								]
								: [ "\t\t\tcall_.Call();" ] ),
							"\t\t},",
						];
					} ),
					"\t} ),",
					"\tDispatch: ( target_, method_, r_, w_ ) => {",
					"\t\tswitch ( method_ ) {",
					...methods.flatMap( ( method, index ) => {
						const args = method.Params.map(
							( p ) => writer.Read( p.Type, "r_" ),
						);
						const call =
							`target_.${ method.Name }${ Params( args ) }`;

						return method.Returns
							? [
								`\t\t\tcase ${ index }: {`,
								`\t\t\t\tconst value_ = ${ call };`,
								...writer.Write(
									method.Returns,
									"value_",
									"w_",
								)
									.map( ( line ) => `\t\t\t\t${ line }` ),
								"\t\t\t\treturn;",
								"\t\t\t}",
							]
							: [ `\t\t\tcase ${ index }: ${ call }; return;` ];
					} ),
					`\t\t\tdefault: throw new Error( \`${ name } has no method `
						+ "${ method_ }` );",
					"\t\t}",
					"\t},",
					...( methods.some( IsFast )
						? FastDispatch( methods )
						: [] ),
					"} );",
				);
			}
		}
	}
	return [...Header, ...writer.ImportLines(), ...body, ""].join( "\n" );
}
