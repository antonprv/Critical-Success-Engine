// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** What a thread's channels offer (the engine's CSChannelHub). */
interface ICheatsChannels {
	Post( channel: string, payload: unknown ): void;
	On( channel: string, handler: ( payload: unknown ) => void ): () => void;
}

/**
 * The channel cheats talk over: the game's list and results to the page, the
 * console's runs back.
 */
export const CheatsChannel = "cse.cheats";

/** What goes over CheatsChannel. */
export type FCheatsMessage =
	| { Op: "list"; Commands: { Name: string; Help: string; }[]; }
	| { Op: "run"; Id: number; Name: string; Args: string[]; }
	| { Op: "result"; Id: number; Lines: string[]; };

/**
 * A cheat's body: the console's arguments in, what it says back out (a line,
 * lines, or nothing).
 */
export type FCheatRun = ( args: string[] ) => string | string[] | void;

/**
 * The game's cheats (`god`, `give gold 100`, `ghost`): console commands the
 * game logic runs. They exist in `vite dev`, Dev and Test builds (the developer
 * console's), and not in a Prod one - `Add` does nothing there.
 *
 * ```ts
 * this.Engine.Cheats.Add( "god", "Toggles taking no damage.", () => {
 *     this.God = !this.God;
 *     return `God mode ${ this.God ? "on" : "off" }`;
 * } );
 * ```
 */
export class CSCheatsService {
	private readonly _cheats = new Map<
		string,
		{ Name: string; Help: string; Run: FCheatRun; }
	>();

	public constructor(
		private readonly _channels?: ICheatsChannels,
		private readonly bIsEnabled: boolean = __CSE_CONSOLE__,
	) {
		_channels?.On(
			CheatsChannel,
			( payload ) => this.ReceiveInternal( payload as FCheatsMessage ),
		);
	}

	/** The cheats there are (none in a Prod build). */
	public get Names(): string[] {
		return [...this._cheats.values()].map( ( cheat ) => cheat.Name );
	}

	/**
	 * Adds a cheat (a name already there is replaced); returns the way to take
	 * it away.
	 */
	public Add( name: string, help: string, run: FCheatRun ): () => void {
		if ( !this.bIsEnabled ) {
			return () => undefined;
		}
		const key = name.toLowerCase();

		this._cheats.set( key, { Name: name, Help: help, Run: run } );
		this.PublishInternal();
		return () => {
			if ( this._cheats.get( key )?.Run === run ) {
				this._cheats.delete( key );
				this.PublishInternal();
			}
		};
	}

	/**
	 * Runs a cheat by name, as the console does; what it says, or why it
	 * couldn't.
	 */
	public Run( name: string, args: string[] = [] ): string[] {
		const cheat = this._cheats.get( name.toLowerCase() );

		if ( !cheat ) {
			return [`No such cheat: ${ name }`];
		}
		try {
			const said = cheat.Run( args );

			return said === undefined
				? []
				: Array.isArray( said )
					? said
					: [said];
		}
		catch ( error ) {
			return [`${ cheat.Name } failed: ${ ( error as Error ).message }`];
		}
	}

	private ReceiveInternal( message: FCheatsMessage ): void {
		if ( message.Op === "run" ) {
			this._channels!.Post(
				CheatsChannel,
				{
					Op: "result",
					Id: message.Id,
					Lines: this.Run( message.Name, message.Args ),
				},
			);
		}
		else if ( message.Op === "list" ) {
			// the page (re)opened: it asks for the list
			this.PublishInternal();
		}
	}

	private PublishInternal(): void {
		this._channels?.Post( CheatsChannel, {
			Op: "list",
			Commands: [...this._cheats.values()].map(
				( cheat ) => ( { Name: cheat.Name, Help: cheat.Help } ),
			),
		} );
	}
}

/** @deprecated Use FCheatsMessage. */
export type { FCheatsMessage as CheatsMessage };

/** @deprecated Use FCheatRun. */
export type { FCheatRun as CheatRun };

/** @deprecated Use CSCheatsService. */
export { CSCheatsService as CheatsService };
