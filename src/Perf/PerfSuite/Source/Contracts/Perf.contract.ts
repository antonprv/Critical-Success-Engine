// Generated from a .contract file by the engine (Contracts/Compile.ts).
// Do not edit: it is rewritten whenever the .contract file changes.

import { Vec3 } from "@cse/core/Engine/Math/Vec3";
import { RegisterContract, type SlotReader, type SlotWriter } from "@cse/scripting";
import { Contract } from "@cse/di";

/** What travels with a call: a struct, a vector, a string. */
export interface Probe {
	Id: number;
	At: Vec3;
	Name: string;
}

/** How a Probe crosses to C#: its fields in order. */
export const ProbeWire = {
	Write: ( w: SlotWriter, value: Probe ): void => {
		w.Number( value.Id );
		w.Vec3( value.At );
		w.String( value.Name );
	},
	Read: ( r: SlotReader ): Probe => ( {
		Id: r.Number(),
		At: new Vec3( r.Number(), r.Number(), r.Number() ),
		Name: r.String(),
	} ),
};

/** Implemented in C# (InteropTarget); TypeScript calls it. */
export interface ICounter {
	Add( amount: number ): number;
	Echo( probe: Probe ): Probe;
}

export const ICounter = Contract<ICounter>( "PerfSuite.ICounter" );

RegisterContract( ICounter, {
	Proxy: ( call_, fast_ ) => ( {
		Add: ( amount: number ): number => {
			if ( fast_ ) {
				return fast_.Call( 0, 1, amount );
			}
			const w_ = call_.Begin( 0 );
			w_.Number( amount );
			const r_ = call_.Call();
			return r_.Number();
		},
		Echo: ( probe: Probe ): Probe => {
			const w_ = call_.Begin( 1 );
			ProbeWire.Write( w_, probe );
			const r_ = call_.Call();
			return ProbeWire.Read( r_ );
		},
	} ),
	Dispatch: ( target_, method_, r_, w_ ) => {
		switch ( method_ ) {
			case 0: {
				const value_ = target_.Add( r_.Number() );
				w_.Number( value_ );
				return;
			}
			case 1: {
				const value_ = target_.Echo( ProbeWire.Read( r_ ) );
				ProbeWire.Write( w_, value_ );
				return;
			}
			default: throw new Error( `ICounter has no method ${ method_ }` );
		}
	},
	DispatchFast: ( target_, method_, n_, at_ ) => {
		switch ( method_ ) {
			case 0: return target_.Add( n_[at_]! );
			default: return undefined;
		}
	},
} );

/** Implemented in TypeScript (InteropLoad); C# calls it. */
export interface IClock {
	Now(): number;
}

export const IClock = Contract<IClock>( "PerfSuite.IClock" );

RegisterContract( IClock, {
	Proxy: ( call_, fast_ ) => ( {
		Now: (): number => {
			if ( fast_ ) {
				return fast_.Call( 0, 0 );
			}
			call_.Begin( 0 );
			const r_ = call_.Call();
			return r_.Number();
		},
	} ),
	Dispatch: ( target_, method_, r_, w_ ) => {
		switch ( method_ ) {
			case 0: {
				const value_ = target_.Now();
				w_.Number( value_ );
				return;
			}
			default: throw new Error( `IClock has no method ${ method_ }` );
		}
	},
	DispatchFast: ( target_, method_, n_, at_ ) => {
		switch ( method_ ) {
			case 0: return target_.Now();
			default: return undefined;
		}
	},
} );
