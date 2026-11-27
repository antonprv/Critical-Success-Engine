// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** What a command writes back: lines of the console's log. */
export interface IConsoleOutput {
	Log( line: string ): void;
}

/**
 * A command: `stat fps`, `trace.start` - its arguments are the words after its
 * name.
 */
export interface FConsoleCommand {
	Name: string;
	Help: string;
	/**
	 * The words a command takes as its first argument (`stat fps`,
	 * `stat unit`): the console offers them as completions, `stat f` ->
	 * `stat fps`.
	 */
	Arguments?: readonly { Name: string; Help: string; }[];
	Execute( args: string[], output: IConsoleOutput ): void;
}

/**
 * A console variable: `t.MaxFPS` shows it, `t.MaxFPS 120` sets it, `t.MaxFPS ?`
 * explains it.
 */
export interface FConsoleVariable {
	Name: string;
	Help: string;
	Value: string;
	ReadOnly?: boolean;
	/**
	 * Where its value last came from (Constructor, Console...), as Unreal shows
	 * it.
	 */
	SetBy: string;
	/** Called after the console set it; the value is the text as typed. */
	Changed?( value: string ): void;
}

/** One line of the completion list under the input line. */
export interface FConsoleCompletion {
	/** What the input line becomes when it is picked. */
	Command: string;
	Help: string;
	Kind: "command" | "variable" | "history";
}

/**
 * The developer console's commands and variables, Unreal's way: a line is a
 * command and its arguments, or a variable (shown, set, or explained with `?`);
 * several commands go in one line separated by `|`. Names ignore case.
 */
export class CSConsoleManager {
	private readonly _commands = new Map<string, FConsoleCommand>();

	private readonly _variables = new Map<string, FConsoleVariable>();

	private readonly _history: string[] = [];

	public constructor( private readonly _historySize = 64 ) {
	}

	/**
	 * The lines executed, oldest first (no repeats: a line run again moves to
	 * the end).
	 */
	public get History(): readonly string[] {
		return this._history;
	}

	public AddCommand( command: FConsoleCommand ): void {
		this._commands.set( command.Name.toLowerCase(), command );
	}

	/** Takes a command away (a cheat the game no longer has). */
	public RemoveCommand( name: string ): void {
		this._commands.delete( name.toLowerCase() );
	}

	/**
	 * A variable with its default (SetBy "Constructor"); returns it to read its
	 * Value.
	 */
	public AddVariable(
		variable: Omit<FConsoleVariable, "SetBy">,
	): FConsoleVariable {
		const added = { ...variable, SetBy: "Constructor" };

		this._variables.set( variable.Name.toLowerCase(), added );
		return added;
	}

	public Variable( name: string ): FConsoleVariable | undefined {
		return this._variables.get( name.toLowerCase() );
	}

	/**
	 * Sets a variable from code (SetBy "Code"); false if there is no such
	 * variable.
	 */
	public Set( name: string, value: string, setBy = "Code" ): boolean {
		const variable = this.Variable( name );

		if ( !variable ) {
			return false;
		}
		variable.Value = value;
		variable.SetBy = setBy;
		variable.Changed?.( value );
		return true;
	}

	/** Restores history saved earlier (oldest first). */
	public LoadHistory( lines: readonly string[] ): void {
		this._history.length = 0;
		for ( const line of lines ) {
			this.RememberInternal( line );
		}
	}

	/**
	 * Runs a line as the console does: echoes it, runs each `|` part, logs what
	 * they say.
	 */
	public Execute( line: string, output: IConsoleOutput ): void {
		const trimmed = line.trim();

		if ( trimmed === "" ) {
			return;
		}
		this.RememberInternal( trimmed );
		output.Log( `Cmd: ${ trimmed }` );
		for ( const part of trimmed.split( "|" ) ) {
			if ( part.trim() !== "" ) {
				this.ExecuteOneInternal( part.trim(), output );
			}
		}
	}

	/**
	 * What the console offers for the input so far: the commands, variables and
	 * a command's arguments that hold every typed word (Unreal's search: `fps
	 * stat` finds `stat fps`), commands that start with it first; with nothing
	 * typed, the history, newest first.
	 */
	public Complete( input: string ): FConsoleCompletion[] {
		const typed = input.trim().toLowerCase();

		if ( typed === "" ) {
			return [...this._history].reverse().map( ( command ) => ( {
				Command: command, Help: "", Kind: "history" as const,
			} ) );
		}
		const words = typed.split( /\s+/u );
		const found: FConsoleCompletion[] = [];
		const match = ( text: string ) => words.every(
			( word ) => text.toLowerCase().includes( word ),
		);

		for ( const command of this._commands.values() ) {
			if ( match( command.Name ) ) {
				found.push( {
					Command: command.Name, Help: command.Help, Kind: "command",
				} );
			}
			for ( const argument of command.Arguments ?? [] ) {
				const full = `${ command.Name } ${ argument.Name }`;

				if ( match( full ) ) {
					found.push( {
						Command: full, Help: argument.Help, Kind: "command",
					} );
				}
			}
		}
		for ( const variable of this._variables.values() ) {
			if ( match( variable.Name ) ) {
				found.push( {
					Command: variable.Name,
					Help: variable.Help,
					Kind: "variable",
				} );
			}
		}
		const starts = ( completion: FConsoleCompletion ) => (
			completion.Command.toLowerCase().startsWith( typed ) ? 0 : 1
		);

		return found.sort( ( a, b ) => starts( a ) - starts( b )
			|| a.Command.localeCompare( b.Command ) );
	}

	/** Every command and variable, for `help`. */
	public Describe(): string[] {
		const lines = [...this._commands.values()].map(
			( command ) => `${ command.Name } - ${ command.Help }`,
		);

		for ( const variable of this._variables.values() ) {
			lines.push( `${ variable.Name } = "${ variable.Value }" - ${
				variable.Help }` );
		}
		return lines.sort( ( a, b ) => a.localeCompare( b ) );
	}

	private ExecuteOneInternal( part: string, output: IConsoleOutput ): void {
		const [head = "", ...args] = part.split( /\s+/u );
		const help = head.endsWith( "?" );
		const name = ( help ? head.slice( 0, -1 ) : head ).toLowerCase();
		const command = this._commands.get( name );

		if ( command ) {
			if ( help || ( args.length === 1 && args[0] === "?" ) ) {
				output.Log( `HELP for '${ command.Name }':` );
				output.Log( command.Help );
				return;
			}
			command.Execute( args, output );
			return;
		}
		const variable = this._variables.get( name );

		if ( !variable ) {
			output.Log( `Command not recognized: ${ part }` );
			return;
		}
		let value = part.slice( head.length ).trim();

		if ( value.length >= 2 && value.startsWith( "\"" )
			&& value.endsWith( "\"" ) ) {
			value = value.slice( 1, -1 );
		}
		if ( help || value === "?" ) {
			output.Log( `HELP for '${ variable.Name }'${
				variable.ReadOnly ? "(ReadOnly)" : "" }:` );
			output.Log( variable.Help );
		}
		else if ( value !== "" ) {
			if ( variable.ReadOnly ) {
				output.Log( `Error: ${ variable.Name } is read only!` );
				return;
			}
			this.Set( variable.Name, value, "Console" );
			output.Log( `${ variable.Name } = "${ variable.Value }"` );
			return;
		}
		output.Log(
			`${ variable.Name } = "${ variable.Value }"      LastSetBy: ${
				variable.SetBy }`,
		);
	}

	private RememberInternal( line: string ): void {
		const at = this._history.indexOf( line );

		if ( at >= 0 ) {
			this._history.splice( at, 1 );
		}
		this._history.push( line );
		if ( this._history.length > this._historySize ) {
			this._history.shift();
		}
	}
}

/** @deprecated Use IConsoleOutput. */
export type { IConsoleOutput as ConsoleOutput };

/** @deprecated Use FConsoleCommand. */
export type { FConsoleCommand as ConsoleCommand };

/** @deprecated Use FConsoleVariable. */
export type { FConsoleVariable as ConsoleVariable };

/** @deprecated Use FConsoleCompletion. */
export type { FConsoleCompletion as ConsoleCompletion };

/** @deprecated Use CSConsoleManager. */
export { CSConsoleManager as ConsoleManager };
