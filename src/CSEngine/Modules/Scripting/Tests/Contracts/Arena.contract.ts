// Generated from a .contract file by the engine (Contracts/Compile.ts).
// Do not edit: it is rewritten whenever the .contract file changes.

import { type Place, PlaceWire, type Team } from "./Shared/Geometry.contract.ts";
import { RegisterContract, type SlotReader, type SlotWriter } from "@cse/scripting";
import { Contract } from "@cse/di";

/**
 * A hit.
 * Two lines of documentation.
 */
export interface Hit {
	Damage: number;
	Where: Place;
	Tags: string[];
	Scores: ( number | null )[];
	By: Team | null;
	Data: Uint8Array;
	Next: Hit | null;
}

/** How a Hit crosses to C#: its fields in order. */
export const HitWire = {
	Write: ( w: SlotWriter, value: Hit ): void => {
		w.Number( value.Damage );
		PlaceWire.Write( w, value.Where );
		w.Number( value.Tags.length );
		for ( const x0_ of value.Tags ) {
			w.String( x0_ );
		}
		w.Number( value.Scores.length );
		for ( const x0_ of value.Scores ) {
			if ( w.Present( x0_ ) ) {
				w.Number( x0_! );
			}
		}
		if ( w.Present( value.By ) ) {
			w.Number( value.By! );
		}
		w.Blob( value.Data );
		if ( w.Present( value.Next ) ) {
			HitWire.Write( w, value.Next! );
		}
	},
	Read: ( r: SlotReader ): Hit => ( {
		Damage: r.Number(),
		Where: PlaceWire.Read( r ),
		Tags: r.Array( () => r.String() ),
		Scores: r.Array( () => ( r.Bool() ? r.Number() : null ) ),
		By: ( r.Bool() ? r.Number() as Team : null ),
		Data: r.Blob(),
		Next: ( r.Bool() ? HitWire.Read( r ) : null ),
	} ),
};

/** The arena: implemented in C# or in TypeScript, called from the other. */
export interface IArena {
	/** Adds points; returns nothing. */
	Add( points: number ): void;
	Total(): number;
	Echo( hit: Hit ): Hit;
	Find( name: string | null, team: Team ): Place | null;
	Count( values: number[][], flag: boolean ): number[];
	Fail( message: string ): void;
	/** Numbers and booleans alone: the fast way. */
	Toggle( on: boolean, weight: number ): boolean;
}

export const IArena = Contract<IArena>( "Sample.IArena" );

RegisterContract( IArena, {
	Proxy: ( call_, fast_ ) => ( {
		Add: ( points: number ): void => {
			if ( fast_ ) {
				fast_.Call( 0, 1, points );
				return;
			}
			const w_ = call_.Begin( 0 );
			w_.Number( points );
			call_.Call();
		},
		Total: (): number => {
			if ( fast_ ) {
				return fast_.Call( 1, 0 );
			}
			call_.Begin( 1 );
			const r_ = call_.Call();
			return r_.Number();
		},
		Echo: ( hit: Hit ): Hit => {
			const w_ = call_.Begin( 2 );
			HitWire.Write( w_, hit );
			const r_ = call_.Call();
			return HitWire.Read( r_ );
		},
		Find: ( name: string | null, team: Team ): Place | null => {
			const w_ = call_.Begin( 3 );
			if ( w_.Present( name ) ) {
				w_.String( name! );
			}
			w_.Number( team );
			const r_ = call_.Call();
			return ( r_.Bool() ? PlaceWire.Read( r_ ) : null );
		},
		Count: ( values: number[][], flag: boolean ): number[] => {
			const w_ = call_.Begin( 4 );
			w_.Number( values.length );
			for ( const x0_ of values ) {
				w_.Number( x0_.length );
				for ( const x1_ of x0_ ) {
					w_.Number( x1_ );
				}
			}
			w_.Bool( flag );
			const r_ = call_.Call();
			return r_.Array( () => r_.Number() );
		},
		Fail: ( message: string ): void => {
			const w_ = call_.Begin( 5 );
			w_.String( message );
			call_.Call();
		},
		Toggle: ( on: boolean, weight: number ): boolean => {
			if ( fast_ ) {
				return fast_.Call( 6, 2, on ? 1 : 0, weight ) !== 0;
			}
			const w_ = call_.Begin( 6 );
			w_.Bool( on );
			w_.Number( weight );
			const r_ = call_.Call();
			return r_.Bool();
		},
	} ),
	Dispatch: ( target_, method_, r_, w_ ) => {
		switch ( method_ ) {
			case 0: target_.Add( r_.Number() ); return;
			case 1: {
				const value_ = target_.Total();
				w_.Number( value_ );
				return;
			}
			case 2: {
				const value_ = target_.Echo( HitWire.Read( r_ ) );
				HitWire.Write( w_, value_ );
				return;
			}
			case 3: {
				const value_ = target_.Find( ( r_.Bool() ? r_.String() : null ), r_.Number() as Team );
				if ( w_.Present( value_ ) ) {
					PlaceWire.Write( w_, value_! );
				}
				return;
			}
			case 4: {
				const value_ = target_.Count( r_.Array( () => r_.Array( () => r_.Number() ) ), r_.Bool() );
				w_.Number( value_.length );
				for ( const x0_ of value_ ) {
					w_.Number( x0_ );
				}
				return;
			}
			case 5: target_.Fail( r_.String() ); return;
			case 6: {
				const value_ = target_.Toggle( r_.Bool(), r_.Number() );
				w_.Bool( value_ );
				return;
			}
			default: throw new Error( `IArena has no method ${ method_ }` );
		}
	},
	DispatchFast: ( target_, method_, n_, at_ ) => {
		switch ( method_ ) {
			case 0: target_.Add( n_[at_]! ); return 0;
			case 1: return target_.Total();
			case 6: return target_.Toggle( n_[at_]! !== 0, n_[at_ + 1]! ) ? 1 : 0;
			default: return undefined;
		}
	},
} );

/** Nothing at all. */
export interface IEmpty {
}

export const IEmpty = Contract<IEmpty>( "Sample.IEmpty" );

RegisterContract( IEmpty, {
	Proxy: ( call_, fast_ ) => ( {
	} ),
	Dispatch: ( target_, method_, r_, w_ ) => {
		switch ( method_ ) {
			default: throw new Error( `IEmpty has no method ${ method_ }` );
		}
	},
} );
