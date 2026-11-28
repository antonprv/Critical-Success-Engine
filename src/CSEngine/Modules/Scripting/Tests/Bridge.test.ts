// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FVec3 } from "@cse/core/Engine/Math/Vec3";
import { FQuat } from "@cse/core/Engine/Math/Quat";
import { Crossings } from "@cse/datastream";
import { Contract, ContainerBuilder } from "@cse/di";
import { describe, expect, it } from "vitest";
import {
	ContractId, FindContract, FromCSharp, IScriptBridge, Implements,
	ImplementsContract, LinkSlots, NoEntity, CSScriptBridge, SlotReader,
	SlotWriter, CSScriptRuntime, ScriptBridge, ScriptRuntime,
	type IScriptSlotTransport,
} from "../Source/Index.ts";
import { IArena, IEmpty, type Hit } from "./Contracts/Arena.contract.ts";
import { Team, type Place } from "./Contracts/Shared/Geometry.contract.ts";

it( "preserves the scripting constructors through the legacy exports", () => {
	expect( ScriptBridge ).toBe( CSScriptBridge );
	expect( ScriptRuntime ).toBe( CSScriptRuntime );
	expect( CSScriptBridge.name ).toBe( "CSScriptBridge" );
	expect( CSScriptRuntime.name ).toBe( "CSScriptRuntime" );
} );

/** The test contract implemented in TypeScript. */
class Arena implements IArena {
	public Points = 0;

	public Add( points: number ): void {
		this.Points += points;
	}

	public Total(): number {
		return this.Points;
	}

	public Echo( hit: Hit ): Hit {
		return hit;
	}

	public Find( name: string | null, team: Team ): Place | null {
		return name === null
			? null
			: {
				At: new FVec3( 1, 2, 3 ),
				Facing: new FQuat( 0, 1, 0, 0 ),
				Name: `${ name } of ${ team }`,
			};
	}

	public Count( values: number[][], flag: boolean ): number[] {
		return values.map(
			( row ) => ( flag
				? row.length
				: row.reduce( ( a, b ) => a + b, 0 ) ),
		);
	}

	public Fail( message: string ): void {
		throw new Error( message );
	}

	public Toggle( on: boolean, weight: number ): boolean {
		if ( weight < 0 ) {
			throw new Error( "negative" );
		}
		return on && weight > 1;
	}
}

/** Two bridges back to back: what one calls, the other serves (as C# would). */
function Pair() {
	const ref: { Served?: CSScriptBridge; } = {};
	const link = LinkSlots( () => ref.Served! );
	const served = ref.Served = new CSScriptBridge( link.Served );
	const arena = new Arena();
	const asked: [string, number][] = [];
	served.Resolver = ( contract, entity ) => {
		asked.push( [contract.Name, entity] );
		return contract === IArena ? arena : null;
	};
	const caller = new CSScriptBridge( link.Caller );

	return { caller, arena, asked, served, link };
}

describe(
	"the bridge: contracts called across, through the generated code",
	() => {
		it(
			"counts each call as it crosses, both ways (nothing encoded: no "
				+ "bytes)",
			() => {
				const { caller } = Pair();
				const remote = caller.CSharp( IArena, 7 );
				const before = { ...Crossings };

				remote.Add( 5 );
				// the call there, served there (here both sides are TypeScript)
				expect( Crossings.Count - before.Count ).toBe( 2 );
				expect( Crossings.Bytes - before.Bytes ).toBe( 0 );
			},
		);

		it(
			"every kind of value crosses both ways; the entity goes with the "
				+ "call",
			() => {
				const { caller, arena, asked } = Pair();
				const remote = caller.CSharp( IArena, 7 );
				remote.Add( 5 );
				remote.Add( 2 );
				expect( [remote.Total(), arena.Points] ).toEqual( [7, 7] );
				expect( asked )
					.toEqual(
						[
							["Sample.IArena", 7],
							["Sample.IArena", 7],
							["Sample.IArena", 7],
						],
					);

				const hit: Hit = {
					Damage: 1.5,
					Where: {
						At: new FVec3( 4, 5, 6 ),
						Facing: new FQuat(),
						Name: null,
					},
					Tags: ["fire", "ice"], Scores: [1, null, 3], By: Team.Blue,
					Data: new Uint8Array( [1, 2, 3] ),
					Next: {
						Damage: 2,
						Where: {
							At: new FVec3(),
							Facing: new FQuat(),
							Name: "n",
						},
						Tags: [],
						Scores: [],
						By: null,
						Data: new Uint8Array(),
						Next: null,
					},
				};
				const back = remote.Echo( hit );
				expect( back ).toEqual( hit );
				expect( back.Where.At ).toBeInstanceOf( FVec3 );
				expect( back.Where.Facing ).toBeInstanceOf( FQuat );

				expect( remote.Find( "Gate", Team.Red ) )
					.toEqual(
						{
							At: new FVec3( 1, 2, 3 ),
							Facing: new FQuat( 0, 1, 0, 0 ),
							Name: "Gate of 0",
						},
					);
				expect( remote.Find( null, Team.Red ) ).toBeNull();
				expect( remote.Count( [[1, 2], []], true ) ).toEqual( [2, 0] );
				expect( remote.Count( [[1, 2], []], false ) ).toEqual( [3, 0] );
				expect( caller.CSharp( IArena ).Total() ).toBe( 7 );
				expect( asked.at( -1 ) ).toEqual( ["Sample.IArena", NoEntity] );
			},
		);

		it(
			"errors come back as exceptions: the implementation's, nothing "
			+ "implementing it, an unknown contract or method",
			() => {
				const { caller } = Pair();
				expect( () => caller.CSharp( IArena ).Fail( "boom" ) )
					.toThrow( "C# Sample.IArena: boom" );
				expect( () => caller.CSharp( IEmpty, 3 ) ).not.toThrow();
				const Unregistered = Contract<{ Go(): void; }>(
					"Game.INothing",
				);
				expect( () => caller.CSharp( Unregistered ) )
					.toThrow(
						"Game.INothing is not a contract both languages know: "
							+ "declare "
					+ "it in a .contract file (and import its generated "
					+ ".contract.ts)",
					);

				const { served, link } = Pair();

				served.Resolver = ( contract ) => ( contract === IArena
					? new Arena()
					: null );
				// a call written straight into the served side's slot
				const answer = ( name: string, method: number ): unknown => {
					const areas = link.Served.Areas( 1, 0 );
					const w = new SlotWriter( areas );

					w.Number( ContractId( name ) );
					w.Number( NoEntity );
					w.Number( method );
					const ok = served.ServeSlot( 0, 0 );
					const r = new SlotReader( areas );

					return ok === 1
						? [ true, r.Number() ]
						: [ false, r.String() ];
				};
				expect( answer( "Sample.IArena", 1 ) ).toEqual( [true, 0] );
				expect( answer( "Sample.IArena", 99 ) )
					.toEqual( [false, "IArena has no method 99"] );
				expect( answer( "Game.INothing", 0 ) ).toEqual( [
					false,
					"TypeScript doesn't know the "
						+ `contract ${ ContractId( "Game.INothing" ) } `
						+ "(is its .contract.ts imported?)",
				] );
				const { caller: through, served: nobody } = Pair();

				nobody.Resolver = () => null;
				expect( () => through.CSharp( IArena, 9 ).Total() )
					.toThrow(
						"C# Sample.IArena: nothing in TypeScript implements "
					+ "Sample.IArena on entity 9 (a component with "
					+ "@Implements, or a binding in an installer)",
					);
				expect( () => through.CSharp( IArena ).Total() )
					.toThrow(
						"C# Sample.IArena: nothing in TypeScript implements "
					+ "Sample.IArena (a component with @Implements, or a "
					+ "binding in an installer)",
					);
				// a bridge the engine hasn't given a resolver answers that
				// nothing implements it
				const bare = Pair();

				bare.served.Resolver = new CSScriptBridge( null ).Resolver;
				expect( () => bare.caller.CSharp( IArena ).Total() ).toThrow(
					"nothing in TypeScript implements Sample.IArena (a "
						+ "component with @Implements, or a binding in "
						+ "an installer)",
				);
				// without slots C# can't be called
				expect(
					() => new CSScriptBridge( null ).CSharp( IArena )
						.Total(),
				)
					.toThrow( "C# Sample.IArena: C# is not connected" );
				expect( FindContract( "Sample.IArena" ) ).toBe( IArena );
				expect( FindContract( "Nope" ) ).toBeNull();
			},
		);

		it(
			"calls nest both ways (TypeScript -> C# -> TypeScript -> ...): "
				+ "each depth keeps its own request and answer",
			() => {
				let depth = 0;
				const ab = LinkSlots( () => b, 3 );
				const ba = LinkSlots( () => a, 3 );
				// each bridge calls through one link and serves through the
				// other
				const both = (
					out: IScriptSlotTransport,
					into: IScriptSlotTransport,
				): IScriptSlotTransport => ( {
					Depths: 3,
					Areas: ( way, d ) => ( way === 0
						? out
						: into ).Areas( way, d ),
					Call: ( d ) => out.Call( d ),
				} );
				const a: CSScriptBridge = new CSScriptBridge(
					both( ab.Caller, ba.Served ),
				);
				const b: CSScriptBridge = new CSScriptBridge(
					both( ba.Caller, ab.Served ),
				);
				const deeper = ( self: CSScriptBridge ) => () => ( {
					Total: () => ( ++depth < 5
						? 1 + self.CSharp( IArena, depth )
							.Total()
						: 100 ),
				} );
				a.Resolver = deeper( a );
				b.Resolver = deeper( b );
				expect( a.CSharp( IArena ).Total() ).toBe( 104 );
				depth = 0;
				// the reused writers and readers again
				expect( b.CSharp( IArena ).Total() ).toBe( 104 );
				// deeper than the slots: refused, the error comes back up
				depth = -10;
				expect( () => a.CSharp( IArena ).Total() )
					.toThrow( "calls nested deeper than 3" );
			},
		);

	},
);

describe( "the bridge and DI", () => {
	it(
		"@FromCSharp fills a field with the C# implementation on the object's "
			+ "entity; FromCSharp() binds the game's",
		() => {
			const { caller, asked } = Pair();

			class Keeper {
				public Entity = { Id: 12 };

				@FromCSharp( IArena ) public Arena!: IArena;
			}

			class Service {
				@FromCSharp( IArena ) public Arena!: IArena;
			}
			const builder = new ContainerBuilder();
			builder.BindInstance( IScriptBridge, caller );
			builder.Bind( IArena ).FromCSharp();
			const container = builder.Build();
			container.Inject( new Keeper() ).Arena.Add( 1 );
			container.Inject( new Service() ).Arena.Add( 1 );
			container.Resolve( IArena ).Add( 1 );
			expect( asked )
				.toEqual(
					[
						["Sample.IArena", 12],
						["Sample.IArena", NoEntity],
						["Sample.IArena", NoEntity],
					],
				);
		},
	);

	it(
		"@FromCSharp without the C# scripts fills the field anyway; each call "
			+ "says why it can't be made",
		async () => {
			class Keeper {
				@FromCSharp( IArena ) public Arena!: IArena;
			}
			const builder = new ContainerBuilder();
			builder.Bind( IScriptBridge ).FromFactory( () => {
				throw new Error( "no C# here" );
			} );
			const keeper = builder.Build().Inject( new Keeper() );

			expect( () => keeper.Arena.Total() )
				.toThrow( "Sample.IArena.Total: no C# here" );
			// not a promise, not iterable
			expect( await Promise.resolve( keeper.Arena ) )
				.toBe( keeper.Arena );
			expect(
				( keeper.Arena as unknown as Record<
					symbol,
					unknown
				> )[Symbol.iterator],
			).toBeUndefined();
		},
	);

	it(
		"@Implements marks a class (and its subclasses) as an implementation "
			+ "of contracts",
		() => {
			@Implements( IArena )
			class Implementing extends Arena {
			}

			class Sub extends Implementing {
			}

			@Implements( IEmpty )
			class Twice extends Sub {
			}
			expect( ImplementsContract( new Sub(), IArena ) ).toBe( true );
			// asked again (every call from C# asks): the kept answer
			expect( ImplementsContract( new Sub(), IArena ) ).toBe( true );
			expect( ImplementsContract( new Twice(), IArena ) ).toBe( true );
			expect( ImplementsContract( new Twice(), IEmpty ) ).toBe( true );
			expect( ImplementsContract( new Arena(), IArena ) ).toBe( false );
			expect(
				ImplementsContract( Object.create( null ) as object, IArena ),
			)
				.toBe( false );
		},
	);
} );
