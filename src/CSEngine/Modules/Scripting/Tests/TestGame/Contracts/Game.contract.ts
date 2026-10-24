// Generated from a .contract file by the engine (Contracts/Compile.ts).
// Do not edit: it is rewritten whenever the .contract file changes.

import { Contract } from "@cse/di";
import { RegisterContract } from "@cse/scripting";
import { Vec3 } from "@cse/core/Engine/Math/Vec3";

/** Counts on a C# component; TypeScript calls it on the component's entity. */
export interface ICounter {
	Add( amount: number ): number;
	Label(): string;
}

export const ICounter = Contract<ICounter>( "TestGame.ICounter" );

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
		Label: (): string => {
			call_.Begin( 1 );
			const r_ = call_.Call();
			return r_.String();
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
				const value_ = target_.Label();
				w_.String( value_ );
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

/** Greets in TypeScript; a C# component calls it. */
export interface IGreeter {
	Greet( name: string, at: Vec3 ): string;
}

export const IGreeter = Contract<IGreeter>( "TestGame.IGreeter" );

RegisterContract( IGreeter, {
	Proxy: ( call_, fast_ ) => ( {
		Greet: ( name: string, at: Vec3 ): string => {
			const w_ = call_.Begin( 0 );
			w_.String( name );
			w_.Vec3( at );
			const r_ = call_.Call();
			return r_.String();
		},
	} ),
	Dispatch: ( target_, method_, r_, w_ ) => {
		switch ( method_ ) {
			case 0: {
				const value_ = target_.Greet( r_.String(), new Vec3( r_.Number(), r_.Number(), r_.Number() ) );
				w_.String( value_ );
				return;
			}
			default: throw new Error( `IGreeter has no method ${ method_ }` );
		}
	},
} );

/** A service of the C# container (bound by the game's C# installer). */
export interface IClock {
	Ticks(): number;
}

export const IClock = Contract<IClock>( "TestGame.IClock" );

RegisterContract( IClock, {
	Proxy: ( call_, fast_ ) => ( {
		Ticks: (): number => {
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
				const value_ = target_.Ticks();
				w_.Number( value_ );
				return;
			}
			default: throw new Error( `IClock has no method ${ method_ }` );
		}
	},
	DispatchFast: ( target_, method_, n_, at_ ) => {
		switch ( method_ ) {
			case 0: return target_.Ticks();
			default: return undefined;
		}
	},
} );
