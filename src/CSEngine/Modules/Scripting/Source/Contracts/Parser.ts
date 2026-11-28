// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	Primitives, type FContractFile,
	type FContractDeclaration, type FContractDiagnostic,
	type FContractEnumMember, type FContractField,
	type FContractMethod, type FContractPosition,
	type FContractPrimitive,
	type FContractTypeRef,
} from "./Syntax.ts";

interface FContractToken extends FContractPosition {
	Kind: "name" | "number" | "symbol" | "end";
	Text: string;
	/** The /// lines right before it. */
	Doc: string;
}

/** Words neither language lets a name be (and the language's own). */
const Reserved = new Set( [
	"abstract", "as", "async", "await", "base", "bool", "boolean", "break",
	"byte", "case", "catch", "char", "checked", "class", "const", "continue",
	"decimal", "default", "delegate", "delete", "do", "double", "else", "enum",
	"event", "explicit", "export", "extends", "extern", "false", "finally",
	"fixed", "float", "for", "foreach", "function", "goto", "if", "implicit",
	"implements", "import", "in", "instanceof", "int", "interface", "internal",
	"is", "let", "lock", "long", "namespace", "new", "null", "object",
	"operator", "out", "override", "package", "params", "private", "protected",
	"public", "readonly", "ref", "return", "sbyte", "sealed", "short", "sizeof",
	"stackalloc", "static", "string", "struct", "super", "switch", "this",
	"throw", "true", "try", "typeof", "uint", "ulong", "unchecked", "unsafe",
	"ushort", "using", "var", "virtual", "void", "volatile", "while", "with",
	"yield", "contract", "bytes", "vec3", "quat", "constructor", "prototype",
] );

class CSContractParseError extends Error {
	public constructor(
		message: string, public readonly At: FContractPosition,
	) {
		super( message );
	}
}

function Tokenize( text: string ): FContractToken[] {
	const tokens: FContractToken[] = [];
	let line = 1;
	let column = 1;
	let doc: string[] = [];
	let i = 0;
	const advance = ( count: number ): void => {
		for ( let k = 0; k < count; k++ ) {
			if ( text[i] === "\n" ) {
				line++;
				column = 1;
			}
			else {
				column++;
			}
			i++;
		}
	};

	while ( i < text.length ) {
		const c = text[i]!;

		if ( /\s/.test( c ) ) {
			advance( 1 );
			continue;
		}
		if ( text.startsWith( "///", i ) ) {
			const end = text.indexOf( "\n", i );
			const stop = end < 0 ? text.length : end;
			doc.push( text.slice( i + 3, stop ).trim() );
			advance( stop - i );
			continue;
		}
		if ( text.startsWith( "//", i ) ) {
			const end = text.indexOf( "\n", i );
			advance( ( end < 0 ? text.length : end ) - i );
			continue;
		}
		if ( text.startsWith( "/*", i ) ) {
			const end = text.indexOf( "*/", i + 2 );

			if ( end < 0 ) {
				throw new CSContractParseError(
					"A comment that never ends (*/ is missing)",
					{ Line: line, Column: column },
				);
			}
			advance( end + 2 - i );
			continue;
		}
		const at = { Line: line, Column: column };
		const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec( text.slice( i ) );
		const number = /^-?[0-9]+/.exec( text.slice( i ) );
		const match = word ?? number;
		const kind = word ? "name" : number ? "number" : "symbol";
		const value = match?.[0] ?? c;

		if ( kind === "symbol" && !"{}():;,?[]=.".includes( c ) ) {
			throw new CSContractParseError( `Unexpected "${ c }"`, at );
		}
		tokens.push(
			{ Kind: kind, Text: value, Doc: doc.join( "\n" ), ...at },
		);
		doc = [];
		advance( value.length );
	}
	tokens.push(
		{ Kind: "end", Text: "", Doc: "", Line: line, Column: column },
	);
	return tokens;
}

class CSContractParser {
	private _at = 0;

	public constructor( private readonly _tokens: FContractToken[] ) {
	}

	private get Next(): FContractToken {
		return this._tokens[this._at]!;
	}

	public File( path: string ): FContractFile {
		let namespace = "";

		if ( this.Next.Text === "namespace" && this.Next.Kind === "name" ) {
			this.TakeInternal();
			const parts = [this.NameInternal( "a namespace" )];

			while ( this.AcceptInternal( "." ) ) {
				parts.push( this.NameInternal( "a namespace" ) );
			}
			this.ExpectInternal( ";" );
			namespace = parts.join( "." );
		}
		const declarations: FContractDeclaration[] = [];

		while ( this.Next.Kind !== "end" ) {
			declarations.push( this.DeclarationInternal() );
		}
		return { Path: path, Namespace: namespace, Declarations: declarations };
	}

	private DeclarationInternal(): FContractDeclaration {
		const start = this.Next;
		const keyword = this.TakeInternal();

		switch ( keyword.Kind === "name" ? keyword.Text : "" ) {
			case "contract": return this.ContractInternal( start );
			case "struct": return this.StructInternal( start );
			case "enum": return this.EnumInternal( start );
			default:
				throw new CSContractParseError(
					`Expected contract, struct or enum, found ${
						Describe( keyword ) }`,
					keyword,
				);
		}
	}

	private ContractInternal( start: FContractToken ): FContractDeclaration {
		const name = this.NameInternal( "a contract name" );
		const methods: FContractMethod[] = [];

		this.ExpectInternal( "{" );
		while ( !this.AcceptInternal( "}" ) ) {
			const token = this.Next;
			const method = this.NameInternal( "a method name" );
			const params: FContractField[] = [];

			this.ExpectInternal( "(" );
			while ( !this.AcceptInternal( ")" ) ) {
				params.push( this.FieldInternal( "a parameter name" ) );
				if ( this.Next.Text !== ")" ) {
					this.ExpectInternal( "," );
				}
			}
			if ( this.Next.Kind === "name"
				&& ( Primitives as readonly string[] )
					.includes( this.Next.Text ) ) {
				throw new CSContractParseError(
					`Expected ":" before the return type, found ${
						Describe( this.Next ) }`,
					this.Next,
				);
			}
			const returns = this.AcceptInternal( ":" ) ? this.TypeInternal() : null;
			this.AcceptInternal( ";" );
			methods.push( {
				Name: method, Params: params,
				Returns: returns?.Kind === "named" && returns.Name === "void"
					? null
					: returns,
				Doc: token.Doc, Line: token.Line, Column: token.Column,
			} );
		}
		return {
			Kind: "contract", Name: name, Methods: methods, Doc: start.Doc,
			Line: start.Line, Column: start.Column,
		};
	}

	private StructInternal( start: FContractToken ): FContractDeclaration {
		const name = this.NameInternal( "a struct name" );
		const fields: FContractField[] = [];

		this.ExpectInternal( "{" );
		while ( !this.AcceptInternal( "}" ) ) {
			fields.push( this.FieldInternal( "a field name" ) );
			if ( !this.AcceptInternal( ";" ) ) {
				this.AcceptInternal( "," );
			}
		}
		return {
			Kind: "struct", Name: name, Fields: fields, Doc: start.Doc,
			Line: start.Line, Column: start.Column,
		};
	}

	private EnumInternal( start: FContractToken ): FContractDeclaration {
		const name = this.NameInternal( "an enum name" );
		const members: FContractEnumMember[] = [];
		let value = 0;

		this.ExpectInternal( "{" );
		while ( !this.AcceptInternal( "}" ) ) {
			const token = this.Next;
			const member = this.NameInternal( "an enum member" );

			if ( this.AcceptInternal( "=" ) ) {
				const number = this.TakeInternal();

				if ( number.Kind !== "number" ) {
					throw new CSContractParseError(
						"Expected a whole number, "
							+ `found ${ Describe( number ) }`,
						number,
					);
				}
				value = Number( number.Text );
			}
			members.push( {
				Name: member, Value: value, Doc: token.Doc,
				Line: token.Line, Column: token.Column,
			} );
			value++;
			if ( !this.AcceptInternal( "," ) ) {
				this.AcceptInternal( ";" );
			}
		}
		return {
			Kind: "enum", Name: name, Members: members, Doc: start.Doc,
			Line: start.Line, Column: start.Column,
		};
	}

	private FieldInternal( what: string ): FContractField {
		const token = this.Next;
		const name = this.NameInternal( what );

		this.ExpectInternal( ":" );
		return {
			Name: name, Type: this.TypeInternal(), Doc: token.Doc,
			Line: token.Line, Column: token.Column,
		};
	}

	/** int, Hit, string?, int[], Hit?[]? */
	private TypeInternal(): FContractTypeRef {
		const token = this.TakeInternal();

		if ( token.Kind !== "name" ) {
			throw new CSContractParseError(
				`Expected a type, found ${ Describe( token ) }`,
				token,
			);
		}
		let type:
		FContractTypeRef = ( Primitives as readonly string[] ).includes(
			token.Text,
		)
			? {
				Kind: "primitive",
				Name: token.Text as FContractPrimitive,
				Nullable: false,
			}
			: { Kind: "named", Name: token.Text, Nullable: false };

		type.Nullable = this.AcceptInternal( "?" );
		while ( this.AcceptInternal( "[" ) ) {
			this.ExpectInternal( "]" );
			type = {
				Kind: "array",
				Element: type,
				Nullable: this.AcceptInternal( "?" ),
			};
		}
		return type;
	}

	private NameInternal( what: string ): string {
		const token = this.TakeInternal();

		if ( token.Kind !== "name" ) {
			throw new CSContractParseError(
				`Expected ${ what }, found ${ Describe( token ) }`,
				token,
			);
		}
		if ( token.Text.endsWith( "_" ) ) {
			throw new CSContractParseError(
				`"${ token.Text }": names ending with "_" are kept for the `
					+ "generated code",
				token,
			);
		}
		if ( what === "a parameter name" && !/^[a-z]/.test( token.Text ) ) {
			throw new CSContractParseError(
				`Parameter "${ token.Text }" must start with a small letter `
					+ "(points, not Points)",
				token,
			);
		}
		if ( Reserved.has( token.Text ) ) {
			throw new CSContractParseError(
				`"${ token.Text }" is a reserved word, it can't be ${ what }`,
				token,
			);
		}
		return token.Text;
	}

	private ExpectInternal( symbol: string ): void {
		const token = this.TakeInternal();

		if ( token.Text !== symbol || token.Kind !== "symbol" ) {
			throw new CSContractParseError(
				`Expected "${ symbol }", found ${ Describe( token ) }`,
				token,
			);
		}
	}

	private AcceptInternal( symbol: string ): boolean {
		if ( this.Next.Kind === "symbol" && this.Next.Text === symbol ) {
			this._at++;
			return true;
		}
		return false;
	}

	private TakeInternal(): FContractToken {
		const token = this.Next;

		if ( token.Kind !== "end" ) {
			this._at++;
		}
		return token;
	}
}

function Describe( token: FContractToken ): string {
	return token.Kind === "end" ? "the end of the file" : `"${ token.Text }"`;
}

/** Reads a .contract file; a syntax error is a diagnostic (and no file). */
export function Parse(
	path: string,
	text: string,
): FContractFile | FContractDiagnostic {
	try {
		return new CSContractParser( Tokenize( text ) ).File( path );
	} catch ( error ) {
		const { At, message } = error as CSContractParseError;

		return { Path: path, Message: message, ...At };
	}
}
