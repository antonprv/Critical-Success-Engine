// Generated from a .contract file by the engine (Contracts/Compile.ts).
// Do not edit: it is rewritten whenever the .contract file changes.

import { Contract } from "@cse/di";
import { RegisterContract } from "@cse/scripting";

/** The round, kept by CGameRules (TypeScript). CStreakTracker reaches it with [FromTypeScript]. */
export interface IRound {
	/** Coins still to find. */
	CoinsLeft(): number;
	/** Seconds before time runs out. */
	SecondsLeft(): number;
}

export const IRound = Contract<IRound>( "TemplateProject.IRound" );

RegisterContract( IRound, {
	Proxy: ( call_, fast_ ) => ( {
		CoinsLeft: (): number => {
			if ( fast_ ) {
				return fast_.Call( 0, 0 );
			}
			call_.Begin( 0 );
			const r_ = call_.Call();
			return r_.Number();
		},
		SecondsLeft: (): number => {
			if ( fast_ ) {
				return fast_.Call( 1, 0 );
			}
			call_.Begin( 1 );
			const r_ = call_.Call();
			return r_.Number();
		},
	} ),
	Dispatch: ( target_, method_, r_, w_ ) => {
		switch ( method_ ) {
			case 0: {
				const value_ = target_.CoinsLeft();
				w_.Number( value_ );
				return;
			}
			case 1: {
				const value_ = target_.SecondsLeft();
				w_.Number( value_ );
				return;
			}
			default: throw new Error( `IRound has no method ${ method_ }` );
		}
	},
	DispatchFast: ( target_, method_, n_, at_ ) => {
		switch ( method_ ) {
			case 0: return target_.CoinsLeft();
			case 1: return target_.SecondsLeft();
			default: return undefined;
		}
	},
} );

/** The streaks, counted by CStreakTracker (C#). CGameRules reaches them with @FromCSharp. */
export interface IStreaks {
	/** The longest streak of this round. */
	Best(): number;
}

export const IStreaks = Contract<IStreaks>( "TemplateProject.IStreaks" );

RegisterContract( IStreaks, {
	Proxy: ( call_, fast_ ) => ( {
		Best: (): number => {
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
				const value_ = target_.Best();
				w_.Number( value_ );
				return;
			}
			default: throw new Error( `IStreaks has no method ${ method_ }` );
		}
	},
	DispatchFast: ( target_, method_, n_, at_ ) => {
		switch ( method_ ) {
			case 0: return target_.Best();
			default: return undefined;
		}
	},
} );
