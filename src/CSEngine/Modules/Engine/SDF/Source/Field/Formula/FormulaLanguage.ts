// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * The language fractal formulas are written in (S6-26, the formula
 * editor): a small GLSL-like text, compiled to JavaScript for the CPU
 * (meshing, physics, rays) and to GLSL for the GPU, so both see the same
 * surface. A formula is
 *
 *   param <type> <name> = <constant> [in [min, max]];   (any number)
 *   init { ... }       once, before the first iteration (optional)
 *   iterate { ... }    every iteration
 *   distance { ... }   the estimate from where the orbit ended (optional;
 *                      by default 0.5 * log(r) * r / dr)
 *
 * over the orbit's state: `z` (vec3, starts at the point), `dr` (float,
 * starts at 1), `c` (vec3, starts at the point: set it to a constant for a
 * Julia set), read-only `p` (the point), `r` (|z| as the iteration began)
 * and `i` (the iteration). Types: float and vec3 (bool in conditions);
 * statements: declarations, =, +=, -=, *=, /=, if / else, and in `distance`
 * return. The frame around it - placing and scaling the fractal, sphere
 * inversion, the bailout, iterations cut by detail, the orbit trap - is the
 * same for every formula (FormulaFrame).
 */

/** A place in the source, 1-based. */
export interface FSdfFormulaPos {
	Line: number;
	Column: number;
}

/** What is wrong with a formula, and where. */
export class FormulaError extends Error {
	public constructor(
		message: string,
		public readonly Pos: FSdfFormulaPos,
	) {
		super( `${ Pos.Line }:${ Pos.Column }: ${ message }` );
		this.name = "FormulaError";
	}
}

export type FSdfFormulaType = "float" | "vec3" | "bool";

export type FSdfFormulaExpr =
	| { Kind: "Number"; Value: number; Pos: FSdfFormulaPos; Type?: FSdfFormulaType; }
	| { Kind: "Name"; Name: string; Pos: FSdfFormulaPos; Type?: FSdfFormulaType; }
	| {
		Kind: "Call";
		Name: string;
		Args: FSdfFormulaExpr[];
		Pos: FSdfFormulaPos;
		Type?: FSdfFormulaType;
	}
	| {
		Kind: "Unary";
		Op: "-" | "!";
		Operand: FSdfFormulaExpr;
		Pos: FSdfFormulaPos;
		Type?: FSdfFormulaType;
	}
	| {
		Kind: "Binary";
		Op: string;
		Left: FSdfFormulaExpr;
		Right: FSdfFormulaExpr;
		Pos: FSdfFormulaPos;
		Type?: FSdfFormulaType;
	}
	| {
		Kind: "Member";
		Object: FSdfFormulaExpr;
		Component: 0 | 1 | 2;
		Pos: FSdfFormulaPos;
		Type?: FSdfFormulaType;
	};

export type FSdfFormulaStmt =
	| {
		Kind: "Declare";
		Type: "float" | "vec3";
		Name: string;
		Init: FSdfFormulaExpr | null;
		Pos: FSdfFormulaPos;
	}
	| {
		Kind: "Assign";
		Name: string;
		Component: 0 | 1 | 2 | null;
		Op: "=" | "+=" | "-=" | "*=" | "/=";
		Value: FSdfFormulaExpr;
		Pos: FSdfFormulaPos;
		/** The variable's type (set by the checker). */
		Target?: "float" | "vec3";
	}
	| {
		Kind: "If";
		Condition: FSdfFormulaExpr;
		Then: FSdfFormulaStmt[];
		Else: FSdfFormulaStmt[] | null;
		Pos: FSdfFormulaPos;
	}
	| { Kind: "Return"; Value: FSdfFormulaExpr; Pos: FSdfFormulaPos; };

export interface FSdfFormulaParam {
	Name: string;
	Type: "float" | "vec3";
	/** One number, or three. */
	Default: number[];
	Min: number | null;
	Max: number | null;
	Pos: FSdfFormulaPos;
}

/** A parsed and checked formula. */
export interface FSdfFormulaProgram {
	Params: FSdfFormulaParam[];
	Init: FSdfFormulaStmt[];
	Iterate: FSdfFormulaStmt[];
	Distance: FSdfFormulaStmt[] | null;
}

/** The orbit's state as the frame keeps it: name, type, writable. */
export const FormulaState: ReadonlyArray<
	readonly [ string, "float" | "vec3", boolean ]
> = [
	[ "z", "vec3", true ],
	[ "dr", "float", true ],
	[ "c", "vec3", true ],
	[ "p", "vec3", false ],
	[ "r", "float", false ],
	[ "i", "float", false ],
];

/** Functions taking a float or a vec3 and working per component. */
const Componentwise1 = new Set( [
	"abs", "sign", "floor", "fract", "sqrt", "sin", "cos", "tan", "asin",
	"acos", "exp", "log",
] );

/** Two-argument ones per component (a float second argument spreads). */
const Componentwise2 = new Set( [ "min", "max", "mod", "pow" ] );

/** Every function a formula may call. */
export const FormulaFunctions: readonly string[] = [
	...Componentwise1,
	...Componentwise2,
	"atan", "clamp", "mix", "length", "dot", "cross", "normalize", "vec3",
];

const Keywords = new Set( [
	"param", "init", "iterate", "distance", "if", "else", "return", "float",
	"vec3", "in",
] );

interface FSdfFormulaToken {
	Kind: "number" | "name" | "symbol" | "end";
	Text: string;
	Value: number;
	Pos: FSdfFormulaPos;
}

const Symbols = [
	"+=", "-=", "*=", "/=", "==", "!=", "<=", ">=", "&&", "||",
	"+", "-", "*", "/", "=", "<", ">", "!", "(", ")", "{", "}", "[", "]",
	",", ";", ".",
];

/** Splits a formula into tokens; line and block comments are skipped. */
function Lex( source: string ): FSdfFormulaToken[] {
	const tokens: FSdfFormulaToken[] = [];
	let at = 0;
	let line = 1;
	let column = 1;
	const Advance = ( count: number ): void => {
		for ( let k = 0; k < count; k++ ) {
			if ( source[at] === "\n" ) {
				line++;
				column = 1;
			} else {
				column++;
			}
			at++;
		}
	};

	while ( at < source.length ) {
		const ch = source[at]!;
		const pos = { Line: line, Column: column };

		if ( /\s/.test( ch ) ) {
			Advance( 1 );
			continue;
		}
		if ( source.startsWith( "//", at ) ) {
			while ( at < source.length && source[at] !== "\n" ) {
				Advance( 1 );
			}
			continue;
		}
		if ( source.startsWith( "/*", at ) ) {
			const end = source.indexOf( "*/", at + 2 );

			if ( end < 0 ) {
				throw new FormulaError( "unclosed comment", pos );
			}
			Advance( end + 2 - at );
			continue;
		}

		const number = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(
			source.slice( at ),
		);

		if ( number ) {
			tokens.push( {
				Kind: "number",
				Text: number[0],
				Value: Number( number[0] ),
				Pos: pos,
			} );
			Advance( number[0].length );
			continue;
		}

		const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec( source.slice( at ) );

		if ( name ) {
			tokens.push( { Kind: "name", Text: name[0], Value: 0, Pos: pos } );
			Advance( name[0].length );
			continue;
		}

		const symbol = Symbols.find( ( s ) => source.startsWith( s, at ) );

		if ( !symbol ) {
			throw new FormulaError( `unexpected '${ ch }'`, pos );
		}
		tokens.push( { Kind: "symbol", Text: symbol, Value: 0, Pos: pos } );
		Advance( symbol.length );
	}
	tokens.push( {
		Kind: "end",
		Text: "end of formula",
		Value: 0,
		Pos: { Line: line, Column: column },
	} );
	return tokens;
}

/** Recursive descent over the tokens. */
class CSSdfFormulaParser {
	private _at = 0;

	public constructor( private readonly _tokens: FSdfFormulaToken[] ) {
	}

	public Program(): FSdfFormulaProgram {
		const program: FSdfFormulaProgram = {
			Params: [],
			Init: [],
			Iterate: [],
			Distance: null,
		};
		const seen = new Set<string>();

		while ( this.PeekInternal().Kind !== "end" ) {
			const token = this.NextInternal();

			if ( token.Text === "param" ) {
				program.Params.push( this.ParamInternal() );
				continue;
			}
			if ( token.Text !== "init" && token.Text !== "iterate"
				&& token.Text !== "distance" ) {
				throw new FormulaError(
					"expected 'param', 'init', 'iterate' or 'distance', not "
						+ `'${ token.Text }'`,
					token.Pos,
				);
			}
			if ( seen.has( token.Text ) ) {
				throw new FormulaError(
					`'${ token.Text }' twice`,
					token.Pos,
				);
			}
			seen.add( token.Text );

			const block = this.BlockInternal();

			if ( token.Text === "init" ) {
				program.Init = block;
			} else if ( token.Text === "iterate" ) {
				program.Iterate = block;
			} else {
				program.Distance = block;
			}
		}
		if ( !seen.has( "iterate" ) ) {
			throw new FormulaError(
				"no 'iterate' block",
				this.PeekInternal().Pos,
			);
		}
		return program;
	}

	private ParamInternal(): FSdfFormulaParam {
		const type = this.TypeInternal();
		const name = this.NameInternal();

		this.ExpectInternal( "=" );

		const value = this.ExpressionInternal();
		const Default = ConstantOf( value );

		if ( Default.length !== ( type === "vec3" ? 3 : 1 ) ) {
			throw new FormulaError(
				`'${ name.Text }' is a ${ type }`,
				value.Pos,
			);
		}

		let min: number | null = null;
		let max: number | null = null;

		if ( this.AcceptInternal( "in" ) ) {
			this.ExpectInternal( "[" );
			min = this.NumberInternal();
			this.ExpectInternal( "," );
			max = this.NumberInternal();
			this.ExpectInternal( "]" );
		}
		this.ExpectInternal( ";" );
		return {
			Name: name.Text,
			Type: type,
			Default,
			Min: min,
			Max: max,
			Pos: name.Pos,
		};
	}

	private BlockInternal(): FSdfFormulaStmt[] {
		const statements: FSdfFormulaStmt[] = [];

		this.ExpectInternal( "{" );
		while ( !this.AcceptInternal( "}" ) ) {
			statements.push( this.StatementInternal() );
		}
		return statements;
	}

	private StatementInternal(): FSdfFormulaStmt {
		const token = this.PeekInternal();

		if ( token.Text === "float" || token.Text === "vec3" ) {
			const type = this.TypeInternal();
			const name = this.NameInternal();
			const init = this.AcceptInternal( "=" ) ? this.ExpressionInternal() : null;

			this.ExpectInternal( ";" );
			return {
				Kind: "Declare",
				Type: type,
				Name: name.Text,
				Init: init,
				Pos: name.Pos,
			};
		}
		if ( this.AcceptInternal( "if" ) ) {
			this.ExpectInternal( "(" );

			const condition = this.ExpressionInternal();

			this.ExpectInternal( ")" );

			const then = this.BlockInternal();
			let otherwise: FSdfFormulaStmt[] | null = null;

			if ( this.AcceptInternal( "else" ) ) {
				otherwise = this.PeekInternal().Text === "if"
					? [ this.StatementInternal() ]
					: this.BlockInternal();
			}
			return {
				Kind: "If",
				Condition: condition,
				Then: then,
				Else: otherwise,
				Pos: token.Pos,
			};
		}
		if ( this.AcceptInternal( "return" ) ) {
			const value = this.ExpressionInternal();

			this.ExpectInternal( ";" );
			return { Kind: "Return", Value: value, Pos: token.Pos };
		}

		const name = this.NameInternal();
		let component: 0 | 1 | 2 | null = null;

		if ( this.AcceptInternal( "." ) ) {
			component = this.ComponentInternal();
		}

		const op = this.NextInternal();

		if ( ![ "=", "+=", "-=", "*=", "/=" ].includes( op.Text ) ) {
			throw new FormulaError(
				`expected an assignment, not '${ op.Text }'`,
				op.Pos,
			);
		}

		const value = this.ExpressionInternal();

		this.ExpectInternal( ";" );
		return {
			Kind: "Assign",
			Name: name.Text,
			Component: component,
			Op: op.Text as "=",
			Value: value,
			Pos: name.Pos,
		};
	}

	private ExpressionInternal(): FSdfFormulaExpr {
		return this.BinaryLevelInternal( 0 );
	}

	/** Binary operators by precedence, lowest first. */
	private static readonly Levels = [
		[ "||" ],
		[ "&&" ],
		[ "==", "!=", "<", ">", "<=", ">=" ],
		[ "+", "-" ],
		[ "*", "/" ],
	];

	private BinaryLevelInternal( level: number ): FSdfFormulaExpr {
		if ( level === CSSdfFormulaParser.Levels.length ) {
			return this.UnaryInternal();
		}

		let left = this.BinaryLevelInternal( level + 1 );

		for ( ;; ) {
			const token = this.PeekInternal();

			if ( token.Kind !== "symbol"
				|| !CSSdfFormulaParser.Levels[level]!.includes( token.Text ) ) {
				return left;
			}
			this.NextInternal();
			// comparisons don't chain
			const right = this.BinaryLevelInternal( level + 1 );

			left = {
				Kind: "Binary",
				Op: token.Text,
				Left: left,
				Right: right,
				Pos: token.Pos,
			};
			if ( level === 2 ) {
				return left;
			}
		}
	}

	private UnaryInternal(): FSdfFormulaExpr {
		const token = this.PeekInternal();

		if ( token.Text === "-" || token.Text === "!" ) {
			this.NextInternal();
			return {
				Kind: "Unary",
				Op: token.Text,
				Operand: this.UnaryInternal(),
				Pos: token.Pos,
			};
		}

		let expr = this.PrimaryInternal();

		while ( this.AcceptInternal( "." ) ) {
			expr = {
				Kind: "Member",
				Object: expr,
				Component: this.ComponentInternal(),
				Pos: expr.Pos,
			};
		}
		return expr;
	}

	private PrimaryInternal(): FSdfFormulaExpr {
		const token = this.NextInternal();

		if ( token.Kind === "number" ) {
			return { Kind: "Number", Value: token.Value, Pos: token.Pos };
		}
		if ( token.Text === "(" ) {
			const inner = this.ExpressionInternal();

			this.ExpectInternal( ")" );
			return inner;
		}
		if ( token.Kind === "name"
			&& ( !Keywords.has( token.Text ) || token.Text === "vec3" ) ) {
			if ( this.AcceptInternal( "(" ) ) {
				const args: FSdfFormulaExpr[] = [];

				if ( !this.AcceptInternal( ")" ) ) {
					do {
						args.push( this.ExpressionInternal() );
					} while ( this.AcceptInternal( "," ) );
					this.ExpectInternal( ")" );
				}
				return {
					Kind: "Call",
					Name: token.Text,
					Args: args,
					Pos: token.Pos,
				};
			}
			return { Kind: "Name", Name: token.Text, Pos: token.Pos };
		}
		throw new FormulaError(
			`expected a value, not '${ token.Text }'`,
			token.Pos,
		);
	}

	private ComponentInternal(): 0 | 1 | 2 {
		const token = this.NextInternal();
		const index = [ "x", "y", "z" ].indexOf( token.Text );

		if ( index < 0 ) {
			throw new FormulaError(
				`expected x, y or z, not '${ token.Text }'`,
				token.Pos,
			);
		}
		return index as 0 | 1 | 2;
	}

	private TypeInternal(): "float" | "vec3" {
		const token = this.NextInternal();

		if ( token.Text !== "float" && token.Text !== "vec3" ) {
			throw new FormulaError(
				`expected float or vec3, not '${ token.Text }'`,
				token.Pos,
			);
		}
		return token.Text;
	}

	private NameInternal(): FSdfFormulaToken {
		const token = this.NextInternal();

		if ( token.Kind !== "name" || Keywords.has( token.Text ) ) {
			throw new FormulaError(
				`expected a name, not '${ token.Text }'`,
				token.Pos,
			);
		}
		return token;
	}

	private NumberInternal(): number {
		const negative = this.AcceptInternal( "-" );
		const token = this.NextInternal();

		if ( token.Kind !== "number" ) {
			throw new FormulaError(
				`expected a number, not '${ token.Text }'`,
				token.Pos,
			);
		}
		return negative ? -token.Value : token.Value;
	}

	private PeekInternal(): FSdfFormulaToken {
		return this._tokens[this._at]!;
	}

	private NextInternal(): FSdfFormulaToken {
		const token = this._tokens[this._at]!;

		if ( token.Kind !== "end" ) {
			this._at++;
		}
		return token;
	}

	private AcceptInternal( text: string ): boolean {
		const token = this.PeekInternal();

		if ( token.Kind !== "number" && token.Text === text ) {
			this._at++;
			return true;
		}
		return false;
	}

	private ExpectInternal( text: string ): void {
		const token = this.NextInternal();

		if ( token.Kind === "number" || token.Text !== text ) {
			throw new FormulaError(
				`expected '${ text }', not '${ token.Text }'`,
				token.Pos,
			);
		}
	}
}

/** A parameter's default: a number, -number or vec3 of numbers. */
function ConstantOf( expr: FSdfFormulaExpr ): number[] {
	if ( expr.Kind === "Number" ) {
		return [ expr.Value ];
	}
	if ( expr.Kind === "Unary" && expr.Op === "-" ) {
		const inner = ConstantOf( expr.Operand );

		if ( inner.length === 1 ) {
			return [ -inner[0]! ];
		}
	}
	if ( expr.Kind === "Call" && expr.Name === "vec3" ) {
		const parts = expr.Args.map( ConstantOf );

		if ( parts.every( ( part ) => part.length === 1 ) ) {
			const values = parts.map( ( part ) => part[0]! );

			if ( values.length === 3 ) {
				return values;
			}
			if ( values.length === 1 ) {
				return [ values[0]!, values[0]!, values[0]! ];
			}
		}
	}
	throw new FormulaError( "a parameter's value is a constant", expr.Pos );
}

/** What a name stands for while checking. */
interface FSdfFormulaSymbol {
	Type: "float" | "vec3";
	Writable: boolean;
}

/** Types every expression and checks every name, assignment and return. */
class CSSdfFormulaChecker {
	private readonly _scopes: Array<Map<string, FSdfFormulaSymbol>> = [];

	public constructor( private readonly _program: FSdfFormulaProgram ) {
	}

	public Check(): void {
		const globals = new Map<string, FSdfFormulaSymbol>();

		for ( const [ name, type, writable ] of FormulaState ) {
			globals.set( name, { Type: type, Writable: writable } );
		}
		for ( const param of this._program.Params ) {
			if ( globals.has( param.Name ) ) {
				throw new FormulaError(
					`'${ param.Name }' is taken`,
					param.Pos,
				);
			}
			globals.set( param.Name, { Type: param.Type, Writable: false } );
		}
		this._scopes.push( globals );
		this.BlockInternal( this._program.Init, false );
		this.BlockInternal( this._program.Iterate, false );
		if ( this._program.Distance ) {
			const distance = this._program.Distance;

			this.BlockInternal( distance, true );
			if ( !EndsInReturn( distance ) ) {
				throw new FormulaError(
					"'distance' must end in a return on every path",
					distance.at( -1 )?.Pos ?? { Line: 1, Column: 1 },
				);
			}
		}
	}

	private BlockInternal( statements: FSdfFormulaStmt[], distance: boolean ): void {
		this._scopes.push( new Map() );
		for ( const statement of statements ) {
			this.StatementInternal( statement, distance );
		}
		this._scopes.pop();
	}

	private StatementInternal( statement: FSdfFormulaStmt, distance: boolean ): void {
		switch ( statement.Kind ) {
			case "Declare": {
				const scope = this._scopes.at( -1 )!;

				if ( this.LookupInternal( statement.Name ) ) {
					throw new FormulaError(
						`'${ statement.Name }' is taken`,
						statement.Pos,
					);
				}
				if ( statement.Init ) {
					this.ExpectInternal( statement.Init, statement.Type );
				}
				scope.set( statement.Name, {
					Type: statement.Type,
					Writable: true,
				} );
				return;
			}
			case "Assign": {
				const symbol = this.LookupInternal( statement.Name );

				if ( !symbol ) {
					throw new FormulaError(
						`no '${ statement.Name }'`,
						statement.Pos,
					);
				}
				if ( !symbol.Writable ) {
					throw new FormulaError(
						`'${ statement.Name }' can't be changed`,
						statement.Pos,
					);
				}

				let target: FSdfFormulaType = symbol.Type;

				statement.Target = symbol.Type;

				if ( statement.Component !== null ) {
					if ( target !== "vec3" ) {
						throw new FormulaError(
							`'${ statement.Name }' has no components`,
							statement.Pos,
						);
					}
					target = "float";
				}

				const value = this.TypeInternal( statement.Value );

				// a float spreads over a vec3 in *= and /=
				if ( value !== target && !( target === "vec3"
					&& value === "float"
					&& ( statement.Op === "*=" || statement.Op === "/=" ) ) ) {
					throw new FormulaError(
						`a ${ value } can't go into a ${ target }`,
						statement.Value.Pos,
					);
				}
				return;
			}
			case "If":
				this.ExpectInternal( statement.Condition, "bool" );
				this.BlockInternal( statement.Then, distance );
				if ( statement.Else ) {
					this.BlockInternal( statement.Else, distance );
				}
				return;
			case "Return":
				if ( !distance ) {
					throw new FormulaError(
						"return only in 'distance'",
						statement.Pos,
					);
				}
				this.ExpectInternal( statement.Value, "float" );
				return;
		}
	}

	private ExpectInternal( expr: FSdfFormulaExpr, type: FSdfFormulaType ): void {
		const actual = this.TypeInternal( expr );

		if ( actual !== type ) {
			throw new FormulaError(
				`expected a ${ type }, not a ${ actual }`,
				expr.Pos,
			);
		}
	}

	private TypeInternal( expr: FSdfFormulaExpr ): FSdfFormulaType {
		expr.Type = this.InferInternal( expr );
		return expr.Type;
	}

	private InferInternal( expr: FSdfFormulaExpr ): FSdfFormulaType {
		switch ( expr.Kind ) {
			case "Number":
				return "float";
			case "Name": {
				const symbol = this.LookupInternal( expr.Name );

				if ( !symbol ) {
					throw new FormulaError( `no '${ expr.Name }'`, expr.Pos );
				}
				return symbol.Type;
			}
			case "Member":
				if ( this.TypeInternal( expr.Object ) !== "vec3" ) {
					throw new FormulaError(
						"only a vec3 has x, y, z",
						expr.Pos,
					);
				}
				return "float";
			case "Unary": {
				const operand = this.TypeInternal( expr.Operand );

				if ( expr.Op === "!"
					? operand !== "bool"
					: operand === "bool" ) {
					throw new FormulaError(
						`'${ expr.Op }' doesn't take a ${ operand }`,
						expr.Pos,
					);
				}
				return operand;
			}
			case "Binary":
				return this.InferBinaryInternal( expr );
			case "Call":
				return this.InferCallInternal( expr );
		}
	}

	private InferBinaryInternal(
		expr: Extract<FSdfFormulaExpr, { Kind: "Binary"; }>,
	): FSdfFormulaType {
		const left = this.TypeInternal( expr.Left );
		const right = this.TypeInternal( expr.Right );

		if ( expr.Op === "&&" || expr.Op === "||" ) {
			if ( left !== "bool" || right !== "bool" ) {
				throw new FormulaError(
					`'${ expr.Op }' joins conditions`,
					expr.Pos,
				);
			}
			return "bool";
		}
		if ( left === "bool" || right === "bool" ) {
			throw new FormulaError(
				`'${ expr.Op }' doesn't take a bool`,
				expr.Pos,
			);
		}
		if ( [ "==", "!=", "<", ">", "<=", ">=" ].includes( expr.Op ) ) {
			if ( left !== "float" || right !== "float" ) {
				throw new FormulaError( "only floats compare", expr.Pos );
			}
			return "bool";
		}
		// + - * / per component; a float spreads over a vec3
		return left === "vec3" || right === "vec3" ? "vec3" : "float";
	}

	private InferCallInternal(
		expr: Extract<FSdfFormulaExpr, { Kind: "Call"; }>,
	): FSdfFormulaType {
		const args = expr.Args.map( ( arg ) => this.TypeInternal( arg ) );
		const Wrong = (): FormulaError => new FormulaError(
			`${ expr.Name }( ${ args.join( ", " ) } ) doesn't exist`,
			expr.Pos,
		);

		if ( args.includes( "bool" ) ) {
			throw Wrong();
		}

		const name = expr.Name;
		const [ a, b, c ] = args;

		if ( Componentwise1.has( name ) ) {
			if ( args.length !== 1 ) {
				throw Wrong();
			}
			return a!;
		}
		if ( Componentwise2.has( name ) ) {
			if ( args.length !== 2 || ( a === "float" && b === "vec3" ) ) {
				throw Wrong();
			}
			return a!;
		}
		switch ( name ) {
			case "atan":
				if ( args.length !== 2 || a !== "float" || b !== "float" ) {
					throw Wrong();
				}
				return "float";
			case "clamp":
				if ( args.length !== 3 || b !== c
					|| ( a === "float" && b === "vec3" ) ) {
					throw Wrong();
				}
				return a!;
			case "mix":
				if ( args.length !== 3 || a !== b || c !== "float" ) {
					throw Wrong();
				}
				return a!;
			case "length":
				if ( args.length !== 1 || a !== "vec3" ) {
					throw Wrong();
				}
				return "float";
			case "dot":
				if ( args.length !== 2 || a !== "vec3" || b !== "vec3" ) {
					throw Wrong();
				}
				return "float";
			case "cross":
				if ( args.length !== 2 || a !== "vec3" || b !== "vec3" ) {
					throw Wrong();
				}
				return "vec3";
			case "normalize":
				if ( args.length !== 1 || a !== "vec3" ) {
					throw Wrong();
				}
				return "vec3";
			case "vec3":
				if ( !( args.length === 1 || args.length === 3 )
					|| args.some( ( arg ) => arg !== "float" ) ) {
					throw Wrong();
				}
				return "vec3";
			default:
				throw new FormulaError( `no function '${ name }'`, expr.Pos );
		}
	}

	private LookupInternal( name: string ): FSdfFormulaSymbol | undefined {
		for ( let i = this._scopes.length - 1; i >= 0; i-- ) {
			const symbol = this._scopes[i]!.get( name );

			if ( symbol ) {
				return symbol;
			}
		}
		return undefined;
	}
}

/** Whether every path through these statements returns. */
function EndsInReturn( statements: FSdfFormulaStmt[] ): boolean {
	const last = statements.at( -1 );

	if ( !last ) {
		return false;
	}
	if ( last.Kind === "Return" ) {
		return true;
	}
	return last.Kind === "If" && last.Else !== null
		&& EndsInReturn( last.Then ) && EndsInReturn( last.Else );
}

/** Parses and checks a formula; throws a FormulaError with its place. */
export function ParseFormula( source: string ): FSdfFormulaProgram {
	const program = new CSSdfFormulaParser( Lex( source ) ).Program();

	new CSSdfFormulaChecker( program ).Check();
	return program;
}

/** @deprecated Use FSdfFormulaPos. */
export type FormulaPos = FSdfFormulaPos;

/** @deprecated Use FSdfFormulaType. */
export type FormulaType = FSdfFormulaType;

/** @deprecated Use FSdfFormulaExpr. */
export type FormulaExpr = FSdfFormulaExpr;

/** @deprecated Use FSdfFormulaStmt. */
export type FormulaStmt = FSdfFormulaStmt;

/** @deprecated Use FSdfFormulaParam. */
export type FormulaParam = FSdfFormulaParam;

/** @deprecated Use FSdfFormulaProgram. */
export type FormulaProgram = FSdfFormulaProgram;
