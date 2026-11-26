// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/* eslint-disable @cse/max-len -- shader code: long expressions read best whole */
import { Vector4 } from "three/webgpu";
import * as Tsl from "three/tsl";
import type { FormulaBase } from "../Field/Formula/FormulaBase";
import {
	FORMULA_MAX_ITERATIONS,
	FORMULA_PARAM_FLOATS,
	FormulaParamSlots,
} from "../Field/Formula/FormulaGlsl";
import type { FormulaExpr, FormulaProgram, FormulaStmt } from "../Field/Formula/FormulaLanguage";

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL: typed loosely */
type N = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const {
	Break, Fn, If, Loop, abs, bool, dot, float, length, log, max, min, pow, sqrt, uniformArray, vec2, vec3,
} = Tsl as unknown as Record<string, N>;
const Functions = Tsl as unknown as Record<string, ( ...args: N[] ) => N>;

/**
 * A formula base (a fractal) on CSRender: the same field as FormulaGlsl's
 * `cseSdfFormula`, written as TSL from the formula's checked program -
 * its parameters and its frame uniforms, so changing a value recompiles
 * nothing. Distance( P, detail ) gives the distance and the orbit trap's
 * fade (the two materials' mix).
 */
export class FormulaNodes {
	/** The parameters' floats (FormulaParamValues). */
	public readonly Params = uniformArray( Array.from( { length: FORMULA_PARAM_FLOATS }, () => 0 ), "float" );

	/** The frame: centre and scale; the inversion and bailout; thickness, distance scale, the materials. */
	public readonly Frame = uniformArray( Array.from( { length: 3 }, () => new Vector4() ), "vec4" );

	private readonly _program: FormulaProgram;

	public constructor( base: FormulaBase ) {
		this._program = base.Program;
		this.Set( base );
	}

	/** The base's values (the same program: parameters and frame changed). */
	public Set( base: FormulaBase ): void {
		const params = base.ParamValues();
		const frame = base.FrameValues();

		params.forEach( ( value, i ) => {
			this.Params.array[i] = value;
		} );
		( this.Frame.array as Vector4[] ).forEach( ( vector, i ) => vector.fromArray( frame, i * 4 ) );
	}

	/** The distance at P (no detail finer than `detail` asked), and the trap's fade. */
	public readonly Distance = Fn( ( [ P, detail ]: N[] ) => {
		const program = this._program;
		const slots = FormulaParamSlots( program );
		const scope = new Map<string, N>();

		for ( const param of program.Params ) {
			const at = slots.get( param.Name )!;

			scope.set( param.Name, param.Type === "vec3"
				? vec3( this.Params.element( at ), this.Params.element( at + 1 ), this.Params.element( at + 2 ) ).toVar()
				: this.Params.element( at ).toVar() );
		}
		const place = this.Frame.element( 0 );
		const shape = this.Frame.element( 1 );
		const look = this.Frame.element( 2 );
		const q = P.sub( place.xyz ).div( place.w )
			.toVar();
		const toWorld = place.w.toVar();
		const clear = float( -1e30 ).toVar();

		If( shape.x.greaterThan( 0 ), () => {
			const r2 = dot( q, q );
			const s = shape.x.div( max( r2, 1e-30 ) );

			clear.assign( shape.y.sub( sqrt( r2 ) ).mul( place.w ) );
			q.mulAssign( s );
			toWorld.divAssign( s );
		} );
		const qdetail = detail.div( toWorld );
		const z = q.toVar();
		const state = {
			z,
			dr: float( 1 ).toVar(),
			c: vec3( q ).toVar(),
			p: vec3( q ).toVar(),
			r: length( q ).toVar(),
			i: float( 0 ).toVar(),
		};

		for ( const [ name, node ] of Object.entries( state ) ) {
			scope.set( name, node );
		}
		new TslEmitter( new Map( scope ), null ).Block( program.Init );
		state.r.assign( length( state.z ) );
		const trap = state.r.toVar();

		Loop( FORMULA_MAX_ITERATIONS, ( { i }: { i: N; } ) => {
			If( float( i ).greaterThanEqual( shape.w )
				.or( state.r.greaterThan( shape.z ) )
				.or( qdetail.mul( state.dr ).greaterThan( 1 ) ), () => {
				Break();
			} );
			state.i.assign( float( i ) );
			new TslEmitter( new Map( scope ), null ).Block( program.Iterate );
			state.r.assign( length( state.z ) );
			trap.assign( min( trap, state.r ) );
		} );
		const fade = min( 1, trap.div( shape.z.mul( 0.5 ) ) );
		const de = float( 0 ).toVar();

		if ( program.Distance ) {
			const done = bool( false ).toVar();

			new TslEmitter( new Map( scope ), { Result: de, Done: done } ).Block( program.Distance );
		} else {
			de.assign( log( max( state.r, 1e-30 ) ).mul( 0.5 )
				.mul( state.r )
				.div( state.dr ) );
		}
		// at the inversion's centre the orbit starts at infinity: no estimate
		// there, the bound answers
		If( de.greaterThan( -1e30 ).and( de.lessThan( 1e30 ) )
			.not(), () => {
			de.assign( 0 );
		} );
		return vec2( max( de.mul( toWorld ).mul( look.y ), clear ).sub( look.x ), fade );
	} ).setLayout( { name: "cseSdfFormula", type: "vec2", inputs: [ { name: "P", type: "vec3" }, { name: "detail", type: "float" } ] } );
}

/** Where `distance` returns to: its result, and whether it returned. */
interface Returning {
	Result: N;
	Done: N;
}

/** A formula's statements as TSL, in the current function. */
class TslEmitter {
	public constructor(
		private readonly _scope: Map<string, N>,
		private readonly _returning: Returning | null,
	) {
	}

	public Block( statements: readonly FormulaStmt[] ): void {
		for ( const statement of statements ) {
			if ( this._returning ) {
				// after a return, nothing more (TSL has no early return)
				If( this._returning.Done.not(), () => this.StatementInternal( statement ) );
			} else {
				this.StatementInternal( statement );
			}
		}
	}

	private StatementInternal( statement: FormulaStmt ): void {
		switch ( statement.Kind ) {
			case "Declare":
				this._scope.set(
					statement.Name,
					( statement.Init ? this.ExprInternal( statement.Init ) : statement.Type === "vec3" ? vec3( 0 ) : float( 0 ) ).toVar(),
				);
				return;
			case "Assign": {
				const target = this._scope.get( statement.Name )!;
				const value = this.ExprInternal( statement.Value );

				if ( statement.Component === null ) {
					target.assign( Combine( statement.Op, target, value ) );
				} else {
					// one component: the vector made again with it
					const parts = [ target.x, target.y, target.z ];

					parts[statement.Component] = Combine( statement.Op, parts[statement.Component], value );
					target.assign( vec3( ...parts ) );
				}
				return;
			}
			case "If": {
				const scope = (): TslEmitter => new TslEmitter( new Map( this._scope ), this._returning );
				const branch = If( this.ExprInternal( statement.Condition ), () => scope().Block( statement.Then ) );

				if ( statement.Else ) {
					branch.Else( () => scope().Block( statement.Else! ) );
				}
				return;
			}
			case "Return":
				this._returning!.Result.assign( this.ExprInternal( statement.Value ) );
				this._returning!.Done.assign( true );
				return;
		}
	}

	private ExprInternal( expr: FormulaExpr ): N {
		switch ( expr.Kind ) {
			case "Number":
				return float( expr.Value );
			case "Name":
				return this._scope.get( expr.Name );
			case "Member":
				return this.ExprInternal( expr.Object )[ "xyz"[expr.Component]! ];
			case "Unary":
				return expr.Op === "-" ? this.ExprInternal( expr.Operand ).negate() : this.ExprInternal( expr.Operand ).not();
			case "Binary":
				return Binary( expr.Op, this.ExprInternal( expr.Left ), this.ExprInternal( expr.Right ) );
			case "Call": {
				const args = expr.Args.map( ( arg ) => this.ExprInternal( arg ) );

				if ( expr.Name === "pow" ) {
					// |x|^y (as the CPU), the exponent spread over a vec3
					const exponent = expr.Type === "vec3" && expr.Args[1]!.Type === "float" ? vec3( args[1] ) : args[1];

					return pow( abs( args[0] ), exponent );
				}
				return Functions[expr.Name]!( ...args );
			}
		}
	}
}

/** An assignment's new value: `=` the value, `+=` and the rest the old one with it. */
function Combine( op: string, old: N, value: N ): N {
	return op === "=" ? value : Binary( op[0]!, old, value );
}

const BinaryOps: Record<string, string> = {
	"+": "add",
	"-": "sub",
	"*": "mul",
	"/": "div",
	"<": "lessThan",
	">": "greaterThan",
	"<=": "lessThanEqual",
	">=": "greaterThanEqual",
	"==": "equal",
	"!=": "notEqual",
	"&&": "and",
	"||": "or",
};

function Binary( op: string, left: N, right: N ): N {
	return left[BinaryOps[op]!]( right );
}
