// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Contract } from "@cse/di";
import { describe, expect, it } from "vitest";
import {
	ContractId, RegisterContract, ScriptBridge, type FastTransport,
} from "../Source/Index.ts";
import { IArena, IEmpty, type Hit } from "./Contracts/Arena.contract.ts";
import type { Place, Team } from "./Contracts/Shared/Geometry.contract.ts";

/** The test contract implemented on the served side (as C# would). */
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

	public Find( _name: string | null, _team: Team ): Place | null {
		return null;
	}

	public Count(): number[] {
		return [];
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

const Length = 16;

/**
 * Two bridges back to back through fast slots: the caller's incoming slot is
 * copied to the served side's outgoing one (as the runtimes share them), its
 * answer back. `depths` slots each way.
 */
function FastPair( depths = 2 ) {
	const callerNumbers = new Float64Array( Length * depths * 2 );
	let servedNumbers = new Float64Array( Length * depths * 2 );
	const served: ScriptBridge = new ScriptBridge( () => new Uint8Array(), {
		// the memory "grows" in every call: the bridge must view it anew
		View: () => servedNumbers,
		Length,
		Depths: depths,
		Call: () => 0,
		TakeError: () => "",
	} );
	const transport: FastTransport = {
		View: () => callerNumbers,
		Length,
		Depths: depths,
		Call: ( depth ) => {
			const from = depth * Length;
			const to = ( depths + depth ) * Length;

			servedNumbers.set(
				callerNumbers.subarray( from, from + Length ),
				to,
			);
			const status = served.ServeFast( depth );

			callerNumbers[from] = servedNumbers[to]!;
			servedNumbers = servedNumbers.slice();
			return status;
		},
		TakeError: () => served.TakeError(),
	};
	const caller = new ScriptBridge( () => {
		throw new Error( "the MessagePack way was taken" );
	}, transport );
	const arena = new Arena();

	served.Resolver = ( contract, entity ) => (
		entity === 9 ? null : contract === IArena ? arena : {}
	);
	return {
		caller,
		served,
		arena,
		transport,
		servedNumbers: () => servedNumbers,
	};
}

describe(
	"fast calls (numbers and booleans as doubles in shared memory)",
	() => {
		it( "methods of numbers alone go the fast way, no MessagePack", () => {
			const { caller, arena } = FastPair();
			let before = 0;

			caller.BeforeCall = () => before++;
			const proxy = caller.CSharp( IArena, 7 );

			proxy.Add( 5 );
			proxy.Add( 2 );
			expect( [ proxy.Total(), arena.Points ] ).toEqual( [ 7, 7 ] );
			expect( proxy.Toggle( true, 2 ) ).toBe( true );
			expect( proxy.Toggle( false, 2 ) ).toBe( false );
			expect( proxy.Toggle( true, 0.5 ) ).toBe( false );
			// the queued commands go first, every call
			expect( before ).toBe( 6 );
			// a method of other values still takes MessagePack
			expect( () => proxy.Fail( "x" ) )
				.toThrow( "the MessagePack way was taken" );
		} );

		it( "a failure crosses back as the error", () => {
			const { caller, served } = FastPair();
			const proxy = caller.CSharp( IArena, 7 );

			expect( () => proxy.Toggle( true, -1 ) )
				.toThrow( "C# Sample.IArena: negative" );
			// taken: nothing waits
			expect( served.TakeError() ).toBe( "" );
			expect( () => caller.CSharp( IArena, 9 ).Total() ).toThrow(
				"C# Sample.IArena: nothing in TypeScript implements "
					+ "Sample.IArena "
				+ "on "
				+ "entity 9",
			);
		} );

		it( "the served side refuses what it can't run", () => {
			const { served, servedNumbers } = FastPair();
			const serve = ( id: number, method: number ): string => {
				const at = 2 * Length;

				servedNumbers().set( [ id, -1, method, 0 ], at );
				expect( served.ServeFast( 0 ) ).toBe( 0 );
				return served.TakeError();
			};

			expect( serve( 12345, 0 ) ).toBe(
				"TypeScript doesn't know the contract 12345 (is its "
					+ ".contract.ts "
				+ "imported?)",
			);
			// Echo takes a struct: no fast way
			expect( serve( ContractId( IArena.Name ), 2 ) )
				.toBe( "Sample.IArena method 2 takes no fast call" );
			// a contract without fast methods
			expect( serve( ContractId( IEmpty.Name ), 0 ) )
				.toBe( "Sample.IEmpty method 0 takes no fast call" );
		} );

		it( "calls nested deeper than the slots are refused", () => {
			const { caller, arena } = FastPair( 1 );
			const proxy = caller.CSharp( IArena, 7 );

			// the served side calls back while the first call is still out
			arena.Total = () => proxy.Total();
			expect( () => proxy.Total() ).toThrow(
				"C# Sample.IArena: C# Sample.IArena: calls nested deeper than "
					+ "1",
			);
		} );

		it(
			"contracts are numbered as C# numbers them, and two numbers never "
				+ "meet",
			() => {
				// FNV-1a (C#: Contracts.IdOf gives the same)
				expect( ContractId( "PerfSuite.ICounter" ) ).toBe( 1734512937 );
				expect( ContractId( "a" ) ).toBe( -468965076 );
				const first = Contract<object>( "Sample.C162789" );
				const second = Contract<object>( "Sample.C379192" );
				const bridge = { Proxy: () => ( {} ), Dispatch: () => null };

				RegisterContract( first, bridge );
				// the same name again: fine
				RegisterContract( first, bridge );
				expect( () => RegisterContract( second, bridge ) ).toThrow(
					"The contracts Sample.C162789 and Sample.C379192 have the "
						+ "same id: "
				+ "rename one",
				);
			},
		);
	},
);
