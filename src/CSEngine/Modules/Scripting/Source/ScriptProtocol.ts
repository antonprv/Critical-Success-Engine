// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	LocalAreas, SlotReader, SlotWriter, type SlotAreas,
} from "./SlotCodec.ts";

// The protocol between this runtime and the C# ScriptHost (CSharp/Protocol.cs,
// where it is described): one call per phase through the phase slot both
// runtimes share (SlotCodec.ts), commands in, results out in the same slot - no
// MessagePack. Both sides must change together.

export const enum Command {
	Create = 0,
	Lifecycle = 1,
	Hook = 2,
	Event = 3,
	Enabled = 4,
	Destroy = 5,
	Transforms = 6,
	Stream = 7,
	Input = 8,
	Time = 9,
}

export const enum Lifecycle {
	Awake = 0,
	Start = 1,
}

export const enum Hook {
	InputUpdate = 0,
	Update = 1,
	UIUpdate = 2,
	PhysicsUpdate = 3,
}

export const enum OverlapEvent {
	TriggerEnter = 0,
	TriggerExit = 1,
	CollisionEnter = 2,
	CollisionExit = 3,
}

export const enum LogLevel {
	Info = 0,
	Warning = 1,
	Error = 2,
}

/**
 * Numbers per transform record: entity, position (3), rotation (x, y, z, w).
 */
export const TransformStride = 8;

/** The input state C# components see in OnInputUpdate. */
export interface InputSnapshot {
	Down: string[];
	JustPressed: string[];
	Values: Record<string, number>;
	Move: [number, number];
}

// a value's kind in SlotValues (CSharp/Protocol.cs)
const enum ValueKind {
	Null = 0,
	Number = 1,
	Boolean = 2,
	Text = 3,
	Bytes = 4,
	Array = 5,
	Map = 6,
}

/**
 * Writes a value without a schema (a component's fields from a scene
 * manifest): its kind, then the value.
 */
export function WriteValue( writer: SlotWriter, value: unknown ): void {
	if ( value === null || value === undefined ) {
		writer.Number( ValueKind.Null );
	}
	else if ( typeof value === "boolean" ) {
		writer.Number( ValueKind.Boolean );
		writer.Bool( value );
	}
	else if ( typeof value === "string" ) {
		writer.Number( ValueKind.Text );
		writer.String( value );
	}
	else if ( value instanceof Uint8Array ) {
		writer.Number( ValueKind.Bytes );
		writer.Blob( value );
	}
	else if ( Array.isArray( value ) ) {
		writer.Number( ValueKind.Array );
		writer.Number( value.length );
		for ( const item of value ) {
			WriteValue( writer, item );
		}
	}
	else if ( typeof value === "object" ) {
		const entries = Object.entries( value );

		writer.Number( ValueKind.Map );
		writer.Number( entries.length );
		for ( const [key, item] of entries ) {
			writer.String( key );
			WriteValue( writer, item );
		}
	}
	else {
		writer.Number( ValueKind.Number );
		writer.Number( Number( value ) );
	}
}

/** A value as WriteValue wrote it. */
export function ReadValue( r: SlotReader ): unknown {
	switch ( r.Number() ) {
		case 1: return r.Number();
		case 2: return r.Bool();
		case 3: return r.String();
		case 4: return r.Blob();
		case 5: return r.Array( () => ReadValue( r ) );
		case 6: return Object.fromEntries(
			r.Array( () => [ r.String(), ReadValue( r ) ] ),
		);
		default: return null;
	}
}

/**
 * A command batch read back the way ScriptHost reads it (tests and tools):
 * each command an array, its kind first (transforms a Float64Array of the
 * records).
 */
export function ReadCommands( areas: SlotAreas ): unknown[][] {
	const r = new SlotReader( areas );

	return r.Array( (): unknown[] => {
		const kind = r.Number() as Command;

		switch ( kind ) {
			case Command.Create:
				return [
					kind, r.Number(), r.Number(), r.String(), r.String(),
					ReadValue( r ),
				];
			case Command.Event:
				return [ kind, r.Number(), r.Number(), r.Number(), r.String() ];
			case Command.Enabled:
				return [ kind, r.Number(), r.Bool() ];
			case Command.Destroy:
				return [ kind, r.Number() ];
			case Command.Transforms:
				return [ kind, r.Numbers( r.Number() * TransformStride ) ];
			case Command.Stream:
				return [ kind, r.Blob() ];
			case Command.Input:
				return [
					kind,
					r.Array( () => r.String() ),
					r.Array( () => r.String() ),
					Object.fromEntries(
						r.Array( () => [ r.String(), r.Number() ] ),
					),
					r.Number(),
					r.Number(),
				];
			case Command.Time:
				return [ kind, r.Number(), r.Number(), r.Number() ];
			default:
				// Lifecycle, Hook: two numbers
				return [ kind, r.Number(), r.Number() ];
		}
	} );
}

/**
 * A phase's commands, written as they come into areas of their own; Take()
 * gives the batch (valid until the next Take) and starts the next one.
 */
export class CommandWriter {
	private _writer = new SlotWriter( LocalAreas() );

	// the batch taken last (commands queued while it runs go to the other)
	private _taken = new SlotWriter( LocalAreas() );

	private _count = 0;

	public constructor() {
		this._writer.Number( 0 );
	}

	public get Count(): number {
		return this._count;
	}

	public Create(
		component: number,
		entity: number,
		entityName: string,
		className: string,
		fields: Record<string, unknown> | null,
	): this {
		const w = this.Begin( Command.Create );

		w.Number( component );
		w.Number( entity );
		w.String( entityName );
		w.String( className );
		WriteValue( w, fields );
		return this;
	}

	public Lifecycle( component: number, kind: Lifecycle ): this {
		const w = this.Begin( Command.Lifecycle );

		w.Number( component );
		w.Number( kind );
		return this;
	}

	public Hook( hook: Hook, dt: number ): this {
		const w = this.Begin( Command.Hook );

		w.Number( hook );
		w.Number( dt );
		return this;
	}

	public Event(
		component: number,
		kind: OverlapEvent,
		other: number,
		otherName: string,
	): this {
		const w = this.Begin( Command.Event );

		w.Number( component );
		w.Number( kind );
		w.Number( other );
		w.String( otherName );
		return this;
	}

	public Enabled( component: number, enabled: boolean ): this {
		const w = this.Begin( Command.Enabled );

		w.Number( component );
		w.Bool( enabled );
		return this;
	}

	public Destroy( component: number ): this {
		this.Begin( Command.Destroy ).Number( component );
		return this;
	}

	/** Transform records (see {@link TransformStride}). */
	public Transforms( records: Float64Array ): this {
		const w = this.Begin( Command.Transforms );
		const count = records.length / TransformStride;

		w.Number( count );
		if ( w.NumberCount + records.length > w.Areas.Numbers.length ) {
			w.Areas.Grow( "Numbers", w.NumberCount + records.length );
		}
		w.Areas.Numbers.set( records, w.NumberCount );
		w.NumberCount += records.length;
		return this;
	}

	/** A DataStream batch for C#. */
	public Stream( batch: Uint8Array ): this {
		this.Begin( Command.Stream ).Blob( batch );
		return this;
	}

	public Input( input: InputSnapshot ): this {
		const w = this.Begin( Command.Input );
		const values = Object.entries( input.Values );

		Strings( w, input.Down );
		Strings( w, input.JustPressed );
		w.Number( values.length );
		for ( const [action, value] of values ) {
			w.String( action );
			w.Number( value );
		}
		w.Number( input.Move[0] );
		w.Number( input.Move[1] );
		return this;
	}

	public Time(
		elapsed: number,
		frameCount: number,
		physicsStepCount: number,
	): this {
		const w = this.Begin( Command.Time );

		w.Number( elapsed );
		w.Number( frameCount );
		w.Number( physicsStepCount );
		return this;
	}

	/** The batch so far (its count first), and an empty writer for the next. */
	public Take(): SlotWriter {
		const batch = this._writer;

		batch.Areas.Numbers[0] = this._count;
		this._writer = this._taken.Reset();
		this._writer.Number( 0 );
		this._taken = batch;
		this._count = 0;
		return batch;
	}

	private Begin( command: Command ): SlotWriter {
		this._writer.Number( command );
		this._count++;
		return this._writer;
	}
}

function Strings( writer: SlotWriter, items: string[] ): void {
	writer.Number( items.length );
	for ( const item of items ) {
		writer.String( item );
	}
}

/** A batch's written part copied into a slot's areas (from their start). */
export function CopyBatch( batch: SlotWriter, into: SlotAreas ): void {
	const from = batch.Areas;

	if ( batch.NumberCount > into.Numbers.length ) {
		into.Grow( "Numbers", batch.NumberCount );
	}
	if ( batch.CharCount > into.Chars.length ) {
		into.Grow( "Chars", batch.CharCount );
	}
	if ( batch.ByteCount > into.Bytes.length ) {
		into.Grow( "Bytes", batch.ByteCount );
	}
	into.Numbers.set( from.Numbers.subarray( 0, batch.NumberCount ) );
	into.Chars.set( from.Chars.subarray( 0, batch.CharCount ) );
	into.Bytes.set( from.Bytes.subarray( 0, batch.ByteCount ) );
}

/** What a phase gave back. */
export interface ScriptResults {
	/** Transform records of the entities C# moved. */
	Transforms: Float64Array;
	/** DataStream batches from C#. */
	Stream: Uint8Array[];
	Toasts: string[];
	Hud: [string, string][];
	Logs: [LogLevel, string][];
	/** Entities C# asked to destroy. */
	Destroy: number[];
	/** Component id, message. */
	Errors: [number, string][];
}

/** Reads a phase's results out of a slot's areas. */
export function ReadResults( areas: SlotAreas ): ScriptResults {
	const r = new SlotReader( areas );

	return {
		// copied out of the slot (it is written again by the next phase)
		Transforms: r.Numbers( r.Number() * TransformStride ),
		Stream: r.Array( () => r.Blob() ),
		Toasts: r.Array( () => r.String() ),
		Hud: r.Array( () => [ r.String(), r.String() ] ),
		Logs: r.Array( () => [ r.Number() as LogLevel, r.String() ] ),
		Destroy: r.Array( () => r.Number() ),
		Errors: r.Array( () => [ r.Number(), r.String() ] ),
	};
}

/** Results written the way C# writes them (tests and fakes of the host). */
export function WriteResults(
	results: Partial<ScriptResults>,
	areas: SlotAreas = LocalAreas(),
): SlotAreas {
	const w = new SlotWriter( areas );
	const transforms = results.Transforms ?? new Float64Array();
	const pairs = ( items: [unknown, string][] | undefined ): void => {
		w.Number( items?.length ?? 0 );
		for ( const [first, second] of items ?? [] ) {
			if ( typeof first === "string" ) {
				w.String( first );
			}
			else {
				w.Number( first as number );
			}
			w.String( second );
		}
	};

	w.Number( transforms.length / TransformStride );
	for ( const value of transforms ) {
		w.Number( value );
	}
	w.Number( results.Stream?.length ?? 0 );
	for ( const batch of results.Stream ?? [] ) {
		w.Blob( batch );
	}
	w.Number( results.Toasts?.length ?? 0 );
	for ( const toast of results.Toasts ?? [] ) {
		w.String( toast );
	}
	pairs( results.Hud );
	pairs( results.Logs );
	w.Number( results.Destroy?.length ?? 0 );
	for ( const entity of results.Destroy ?? [] ) {
		w.Number( entity );
	}
	pairs( results.Errors );
	return areas;
}
