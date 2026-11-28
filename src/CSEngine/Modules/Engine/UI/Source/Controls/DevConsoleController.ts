// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlEvents } from "../Core/ControlBase";

/** Unreal's console states: closed; one input line at the bottom; the log over most of the screen. */
export type FDevConsoleMode = "closed" | "typing" | "open";

/** One line of the completion list (Unreal's FAutoCompleteCommand). */
export interface FDevConsoleCompletion {
	Command: string;
	Help: string;
	Kind: "command" | "variable" | "history";
}

/** Unreal's MAX_AUTOCOMPLETION_LINES: the list shows this many, then "[N more matches]". */
export const MaxCompletionLines = 20;

export type FDevConsoleEvents = FControlEvents & {
	/** Enter: the line to run (may be empty: the console closes). */
	submit: [line: string];
	/** Escape on an empty line. */
	close: [];
};

/**
 * The developer console widget's state, Unreal's way (UConsole): the typed line,
 * the completions for it (the console's commands and variables; the history
 * for an empty line), the one picked, the log and how far it is scrolled. The
 * page's console fills the log and the mode and answers the completions.
 */
export class CSDevConsoleController extends CSControlBase<FDevConsoleEvents> {
	public Mode: FDevConsoleMode = "closed";

	/** The log, oldest first, each line in its color. */
	public Lines: { Text: string; Color: string; }[] = [];

	public Value = "";

	public Completions: FDevConsoleCompletion[] = [];

	/** The picked completion (0: the one nearest the input line). */
	public Cursor = 0;

	/** Lines the log is scrolled back by (0: the newest at the bottom). */
	public Scroll = 0;

	/** What the last Tab completed to: a Tab again moves on (Unreal's LastAutoCompletedCommand). */
	private _completed: string | null = null;

	private _completer: ( input: string ) => FDevConsoleCompletion[] = () => [];

	/** Where completions come from (the page's console). */
	public SetCompleter( completer: ( input: string ) => FDevConsoleCompletion[] ): void {
		this._completer = completer;
		this.CompleteInternal();
	}

	public SetMode( mode: FDevConsoleMode ): void {
		this.Mode = mode;
		if ( mode === "closed" ) {
			this.ClearInternal();
		}
	}

	public SetLines( lines: readonly { Text: string; Color: string; }[] ): void {
		this.Lines = [...lines];
		this.Scroll = Math.min( this.Scroll, Math.max( 0, this.Lines.length - 1 ) );
	}

	/** What is typed changed: the list follows it. */
	public Input( value: string ): void {
		this.Value = value;
		this._completed = null;
		this.CompleteInternal();
	}

	/** The shown part of the list: at most MaxCompletionLines, and how many more there are. */
	public get Shown(): { Items: FDevConsoleCompletion[]; More: number; } {
		return {
			Items: this.Completions.slice( 0, MaxCompletionLines ),
			More: Math.max( 0, this.Completions.length - MaxCompletionLines ),
		};
	}

	/** The faded rest of the picked completion after what is typed (Unreal's PrecompletedInputLine). */
	public get Precompleted(): string {
		const picked = this.Completions[this.Cursor]?.Command ?? "";

		return this.Value !== "" && picked.toLowerCase().startsWith( this.Value.toLowerCase() )
			? picked.slice( this.Value.length )
			: "";
	}

	/** A key in the input line; true when the console used it. */
	public KeyDown( code: string, modifiers: { Shift?: boolean; Ctrl?: boolean; } = {} ): boolean {
		switch ( code ) {
			case "Enter":
			case "NumpadEnter": {
				const line = this.Value;

				this.ClearInternal();
				this.Events.Emit( "submit", line );
				return true;
			}
			case "Escape":
				if ( this.Value !== "" ) {
					this.ClearInternal();
				}
				else {
					this.Events.Emit( "close" );
				}
				return true;
			case "Tab":
				if ( this.Completions.length > 0 ) {
					const picked = this.Completions[this.Cursor]!.Command;

					// a second Tab on what the first completed walks the list
					if ( this._completed === this.Value && this.Completions.length > 1 ) {
						this.MoveInternal( modifiers.Shift ? -1 : 1 );
					}
					else if ( modifiers.Shift ) {
						this.MoveInternal( -1 );
					}
					else {
						this.PickInternal( picked );
					}
					this._completed = this.Value;
				}
				return true;
			case "ArrowUp":
			case "ArrowDown":
				if ( this.Completions.length === 0 ) {
					// nothing typed matches: the history
					this.Completions = this._completer( "" );
					this.Cursor = -1;
				}
				if ( this.Completions.length > 0 ) {
					this.MoveInternal( code === "ArrowUp" ? 1 : -1 );
				}
				return true;
			case "PageUp":
				this.Scroll = Math.min( Math.max( 0, this.Lines.length - 1 ), this.Scroll + ( modifiers.Ctrl ? 5 : 1 ) );
				return true;
			case "PageDown":
				this.Scroll = Math.max( 0, this.Scroll - ( modifiers.Ctrl ? 5 : 1 ) );
				return true;
			default:
				return false;
		}
	}

	/** The mouse wheel over the log (Unreal's MouseScrollUp/Down). */
	public Wheel( deltaY: number ): void {
		this.KeyDown( deltaY < 0 ? "PageUp" : "PageDown" );
	}

	/** A completion clicked: the input line becomes it. */
	public Choose( index: number ): void {
		const completion = this.Completions[index];

		if ( completion ) {
			this.Cursor = index;
			this.PickInternal( completion.Command );
		}
	}

	/** Up (away from the input line) or down the list, round at the ends; the line becomes the picked one. */
	private MoveInternal( step: number ): void {
		const count = Math.min( this.Completions.length, MaxCompletionLines );

		this.Cursor = ( ( this.Cursor + step ) % count + count ) % count;
		this.PickInternal( this.Completions[this.Cursor]!.Command );
	}

	/** The line becomes the pick; the list stays as it is while it is walked (Unreal's bAutoCompleteLocked). */
	private PickInternal( command: string ): void {
		this.Value = command;
	}

	private CompleteInternal(): void {
		this.Completions = this.Value.trim() === "" ? [] : this._completer( this.Value );
		this.Cursor = 0;
	}

	private ClearInternal(): void {
		this.Value = "";
		this.Completions = [];
		this.Cursor = 0;
		this._completed = null;
	}
}

/** @deprecated Use FDevConsoleEvents. */
export type { FDevConsoleEvents as DevConsoleEvents };

/** @deprecated Use FDevConsoleCompletion. */
export type { FDevConsoleCompletion as DevConsoleCompletion };

/** @deprecated Use FDevConsoleMode. */
export type { FDevConsoleMode as DevConsoleMode };

export { CSDevConsoleController as DevConsoleController };
