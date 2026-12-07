// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	LocalAreas, ReadValue, CSSlotReader, CSSlotWriter, WriteValue,
	type FSlotAreas,
	type FStreamBatch,
} from "@cse/datastream";

// The protocol between this runtime and the C# ScriptHost (CSharp/Protocol.cs,
// where it is described): one call per phase through the phase slot both
// runtimes share (SlotCodec.ts), commands in, results out in the same slot - no
// MessagePack. Both sides must change together.

export const enum EScriptCommand {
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

export const enum EScriptLifecycle {
	Awake = 0,
	Start = 1,
}

export const enum EScriptHook {
	InputUpdate = 0,
	Update = 1,
	UIUpdate = 2,
	PhysicsUpdate = 3,
}

export const enum EScriptOverlapEvent {
	TriggerEnter = 0,
	TriggerExit = 1,
	CollisionEnter = 2,
	CollisionExit = 3,
}

export const enum EScriptLogLevel {
	Info = 0,
	Warning = 1,
	Error = 2,
}

/**
 * Numbers per transform record: entity, position (3), rotation (x, y, z, w).
 */
export const TransformStride = 8;

/** The input state C# components see in OnInputUpdate. */
export interface FScriptInputSnapshot {
	Down: string[];
	JustPressed: string[];
	Values: Record<string, number>;
	Move: [number, number];
}

/**
 * A command batch read back the way ScriptHost reads it (tests and tools):
 * each command an array, its kind first (transforms a Float64Array of the
 * records).
 */
export function ReadCommands( areas: FSlotAreas ): unknown[][] {
	const r = new CSSlotReader( areas );

	return r.Array( (): unknown[] => {
		const kind = r.Number() as EScriptCommand;

		switch ( kind ) {
			case EScriptCommand.Create:
				return [
					kind, r.Number(), r.Number(), r.String(), r.String(),
					ReadValue( r ),
				];
			case EScriptCommand.Event:
				return [ kind, r.Number(), r.Number(), r.Number(), r.String() ];
			case EScriptCommand.Enabled:
				return [ kind, r.Number(), r.Bool() ];
			case EScriptCommand.Destroy:
				return [ kind, r.Number() ];
			case EScriptCommand.Transforms:
				return [ kind, r.Numbers( r.Number() * TransformStride ) ];
			case EScriptCommand.Stream:
				return [ kind, r.Batch() ];
			case EScriptCommand.Input:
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
			case EScriptCommand.Time:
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
export class CSScriptCommandWriter {
	private _writer = new CSSlotWriter( LocalAreas() );

	// the batch taken last (commands queued while it runs go to the other)
	private _taken = new CSSlotWriter( LocalAreas() );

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
		const w = this.BeginInternal( EScriptCommand.Create );

		w.Number( component );
		w.Number( entity );
		w.String( entityName );
		w.String( className );
		WriteValue( w, fields );
		return this;
	}

	public Lifecycle( component: number, kind: EScriptLifecycle ): this {
		const w = this.BeginInternal( EScriptCommand.Lifecycle );

		w.Number( component );
		w.Number( kind );
		return this;
	}

	public Hook( hook: EScriptHook, dt: number ): this {
		const w = this.BeginInternal( EScriptCommand.Hook );

		w.Number( hook );
		w.Number( dt );
		return this;
	}

	public Event(
		component: number,
		kind: EScriptOverlapEvent,
		other: number,
		otherName: string,
	): this {
		const w = this.BeginInternal( EScriptCommand.Event );

		w.Number( component );
		w.Number( kind );
		w.Number( other );
		w.String( otherName );
		return this;
	}

	public Enabled( component: number, enabled: boolean ): this {
		const w = this.BeginInternal( EScriptCommand.Enabled );

		w.Number( component );
		w.Bool( enabled );
		return this;
	}

	public Destroy( component: number ): this {
		this.BeginInternal( EScriptCommand.Destroy ).Number( component );
		return this;
	}

	/** Transform records (see {@link TransformStride}). */
	public Transforms( records: Float64Array ): this {
		const w = this.BeginInternal( EScriptCommand.Transforms );
		const count = records.length / TransformStride;

		w.Number( count );
		if ( w.NumberCount + records.length > w.Areas.Numbers.length ) {
			w.Areas.Grow( "Numbers", w.NumberCount + records.length );
		}
		w.Areas.Numbers.set( records, w.NumberCount );
		w.NumberCount += records.length;
		return this;
	}

	/** A CSDataStream batch for C#, embedded (C# reads it in place). */
	public Stream( batch: FStreamBatch ): this {
		this.BeginInternal( EScriptCommand.Stream ).Append( batch );
		return this;
	}

	public Input( input: FScriptInputSnapshot ): this {
		const w = this.BeginInternal( EScriptCommand.Input );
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
		const w = this.BeginInternal( EScriptCommand.Time );

		w.Number( elapsed );
		w.Number( frameCount );
		w.Number( physicsStepCount );
		return this;
	}

	/** The batch so far (its count first), and an empty writer for the next. */
	public Take(): CSSlotWriter {
		const batch = this._writer;

		batch.Areas.Numbers[0] = this._count;
		this._writer = this._taken.Reset();
		this._writer.Number( 0 );
		this._taken = batch;
		this._count = 0;
		return batch;
	}

	private BeginInternal( command: EScriptCommand ): CSSlotWriter {
		this._writer.Number( command );
		this._count++;
		return this._writer;
	}
}

function Strings( writer: CSSlotWriter, items: string[] ): void {
	writer.Number( items.length );
	for ( const item of items ) {
		writer.String( item );
	}
}

/** A batch's written part copied into a slot's areas (from their start). */
export function CopyBatch( batch: CSSlotWriter, into: FSlotAreas ): void {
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

/**
 * Managed source/stack supplied by the host, never parsed from display text.
 */
export interface FScriptLogMetadata {
	Category?: string;
	SourceFile?: string;
	SourceLine?: number;
	Stack?: string;
}

/** What a phase gave back. */
export interface FScriptResults {
	/** Transform records of the entities C# moved. */
	Transforms: Float64Array;
	/** CSDataStream batches from C#. */
	Stream: FStreamBatch[];
	Toasts: string[];
	Hud: [string, string][];
	Logs: [EScriptLogLevel, string][];
	LogMetadata?: FScriptLogMetadata[];
	ErrorMetadata?: FScriptLogMetadata[];
	/** Entities C# asked to destroy. */
	Destroy: number[];
	/** Component id, message. */
	Errors: [number, string][];
}

/** Reads a phase's results out of a slot's areas. */
export function ReadResults(
	areas: FSlotAreas,
	metadataVersion?: 1 | 2,
): FScriptResults {
	const r = new CSSlotReader( areas );

	const results: FScriptResults = {
		// copied out of the slot (it is written again by the next phase)
		Transforms: r.Numbers( r.Number() * TransformStride ),
		Stream: r.Array( () => r.Batch() ),
		Toasts: r.Array( () => r.String() ),
		Hud: r.Array( () => [ r.String(), r.String() ] ),
		Logs: r.Array( () => [ r.Number() as EScriptLogLevel, r.String() ] ),
		Destroy: r.Array( () => r.Number() ),
		Errors: r.Array( () => [ r.Number(), r.String() ] ),
	};

	if ( metadataVersion === 1 || metadataVersion === 2 ) {
		const readMetadata = (): FScriptLogMetadata => {
			const file = r.String();
			const line = r.Number();
			const stack = r.String();

			return {
				...( file && Number.isSafeInteger( line ) && line > 0
					? { SourceFile: file, SourceLine: line } : {} ),
				...( stack ? { Stack: stack } : {} ),
			};
		};
		results.LogMetadata = results.Logs.map( readMetadata );
		results.ErrorMetadata = results.Errors.map( readMetadata );
		if ( metadataVersion === 2 ) {
			for ( const item of results.LogMetadata ) {
				const category = r.String();

				if ( category ) {
					item.Category = category;
				}
			}
		}
	}
	return results;
}

/** Results written the way C# writes them (tests and fakes of the host). */
export function WriteResults(
	results: Partial<FScriptResults>,
	areas: FSlotAreas = LocalAreas(),
): FSlotAreas {
	const w = new CSSlotWriter( areas );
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
		w.Append( batch );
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
	{
		const writeMetadata = (
			count: number,
			items: FScriptLogMetadata[] = [],
		): void => {
			for ( let i = 0; i < count; i++ ) {
				const item = items[i];
				w.String( item?.SourceFile ?? "" );
				w.Number( item?.SourceLine ?? 0 );
				w.String( item?.Stack ?? "" );
			}
		};
		writeMetadata( results.Logs?.length ?? 0, results.LogMetadata );
		writeMetadata( results.Errors?.length ?? 0, results.ErrorMetadata );
		for ( let i = 0; i < ( results.Logs?.length ?? 0 ); i++ ) {
			w.String( results.LogMetadata?.[i]?.Category ?? "" );
		}
	}
	return areas;
}

/** @deprecated Use EScriptCommand. */
export { EScriptCommand as Command };

/** @deprecated Use EScriptLifecycle. */
export { EScriptLifecycle as Lifecycle };

/** @deprecated Use EScriptHook. */
export { EScriptHook as Hook };

/** @deprecated Use EScriptOverlapEvent. */
export { EScriptOverlapEvent as OverlapEvent };

/** @deprecated Use EScriptLogLevel. */
export { EScriptLogLevel as LogLevel };

/** @deprecated Use FScriptInputSnapshot. */
export type { FScriptInputSnapshot as InputSnapshot };

/** @deprecated Use FScriptResults. */
export type { FScriptResults as ScriptResults };

/** @deprecated Use CSScriptCommandWriter. */
export { CSScriptCommandWriter as CommandWriter };
