// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// How a contract call's values lie in memory both runtimes share: three typed
// areas, each with its own cursor - numbers (Float64Array: int, float, double,
// bool, counts and lengths), the UTF-16 units of strings (Uint16Array) and raw
// bytes (Uint8Array). The fields go in the order the contract declares them, no
// type tags, no names: the generated code on each side knows the layout
// (DotNet/SlotCodec.cs reads and writes the same areas as double[], char[],
// byte[]). Nothing is encoded or parsed - values are written and read by index.
// CSDataStream batches and the C# scripts' phases lie in such areas too.
//   int, float, double: a number; bool: a number (1 or 0);
//   string: its length (a number) and its units; bytes: length and the bytes;
//   vec3, quat: 3 and 4 numbers (the generated code makes the Vec3 and Quat);
//   an array: its count (a number) and its items;
//   a nullable value: a number (1 there, 0 null) before it.

/** The three areas, as a reader sees them. */
export interface FSlotView {
	Numbers: Float64Array;
	Chars: Uint16Array;
	Bytes: Uint8Array;
}

/**
 * A batch on its own (a CSDataStream batch): areas of exactly what was written,
 * in buffers of their own - a worker link transfers them, nothing is copied.
 */
export type FStreamBatch = FSlotView;

/** A batch's buffers, to transfer it to another thread (postMessage). */
export function BatchBuffers( batch: FStreamBatch ): ArrayBuffer[] {
	return [
		batch.Numbers.buffer as ArrayBuffer,
		batch.Chars.buffer as ArrayBuffer,
		batch.Bytes.buffer as ArrayBuffer,
	];
}

/** Where a writer puts its values: the three areas, which may grow. */
export interface FSlotAreas extends FSlotView {
	/**
	 * Room for at least `count` items in an area (what was written stays);
	 * the areas are asked again after.
	 */
	Grow( area: "Numbers" | "Chars" | "Bytes", count: number ): void;
}

/** Areas of their own, in this realm (a fallback, and tests). */
export function LocalAreas(): FSlotAreas {
	const areas: FSlotAreas = {
		Numbers: new Float64Array( 64 ),
		Chars: new Uint16Array( 256 ),
		Bytes: new Uint8Array( 256 ),
		Grow( area, count ) {
			const old = areas[area];
			const grown = new ( old.constructor as new (
				n: number
			) => typeof old )(
				Math.max( count, old.length * 2 ),
			);

			grown.set( old as never );
			( areas as unknown as Record<string, unknown> )[area] = grown;
		},
	};

	return areas;
}

/** Writes values one after another into the areas. */
export class CSSlotWriter {
	/** How many numbers, units and bytes were written. */
	public NumberCount = 0;

	public CharCount = 0;

	public ByteCount = 0;

	public constructor( public Areas: FSlotAreas ) {
	}

	public Reset( areas: FSlotAreas = this.Areas ): this {
		this.Areas = areas;
		this.NumberCount = this.CharCount = this.ByteCount = 0;
		return this;
	}

	public Number( value: number ): void {
		if ( this.NumberCount >= this.Areas.Numbers.length ) {
			this.Areas.Grow( "Numbers", this.NumberCount + 1 );
		}
		this.Areas.Numbers[this.NumberCount++] = value;
	}

	public Bool( value: boolean ): void {
		this.Number( value ? 1 : 0 );
	}

	public String( value: string ): void {
		const length = value.length;

		this.Number( length );
		if ( this.CharCount + length > this.Areas.Chars.length ) {
			this.Areas.Grow( "Chars", this.CharCount + length );
		}
		const chars = this.Areas.Chars;

		for ( let i = 0; i < length; i++ ) {
			chars[this.CharCount + i] = value.charCodeAt( i );
		}
		this.CharCount += length;
	}

	public Blob( value: Uint8Array ): void {
		this.Number( value.length );
		if ( this.ByteCount + value.length > this.Areas.Bytes.length ) {
			this.Areas.Grow( "Bytes", this.ByteCount + value.length );
		}
		this.Areas.Bytes.set( value, this.ByteCount );
		this.ByteCount += value.length;
	}

	public Vec3( value: { X: number; Y: number; Z: number; } ): void {
		this.Number( value.X );
		this.Number( value.Y );
		this.Number( value.Z );
	}

	public Quat(
		value: { X: number; Y: number; Z: number; W: number; },
	): void {
		this.Number( value.X );
		this.Number( value.Y );
		this.Number( value.Z );
		this.Number( value.W );
	}

	/** Whether a nullable value follows (true) or it is null. */
	public Present( value: unknown ): boolean {
		const present = value !== null && value !== undefined;

		this.Number( present ? 1 : 0 );
		return present;
	}

	/**
	 * A batch embedded: its three lengths, then its areas, each at its own
	 * cursor (read back with {@link CSSlotReader.Batch}).
	 */
	public Append( batch: FStreamBatch ): void {
		this.Number( batch.Numbers.length );
		this.Number( batch.Chars.length );
		this.Number( batch.Bytes.length );
		this.RawInternal( batch.Numbers, batch.Chars, batch.Bytes );
	}

	/** What was written, as a batch of its own (copied out). */
	public ToBatch(): FStreamBatch {
		return {
			Numbers: this.Areas.Numbers.slice( 0, this.NumberCount ),
			Chars: this.Areas.Chars.slice( 0, this.CharCount ),
			Bytes: this.Areas.Bytes.slice( 0, this.ByteCount ),
		};
	}

	private RawInternal(
		numbers: Float64Array,
		chars: Uint16Array,
		bytes: Uint8Array,
	): void {
		const areas = this.Areas;

		if ( this.NumberCount + numbers.length > areas.Numbers.length ) {
			areas.Grow( "Numbers", this.NumberCount + numbers.length );
		}
		if ( this.CharCount + chars.length > areas.Chars.length ) {
			areas.Grow( "Chars", this.CharCount + chars.length );
		}
		if ( this.ByteCount + bytes.length > areas.Bytes.length ) {
			areas.Grow( "Bytes", this.ByteCount + bytes.length );
		}
		areas.Numbers.set( numbers, this.NumberCount );
		areas.Chars.set( chars, this.CharCount );
		areas.Bytes.set( bytes, this.ByteCount );
		this.NumberCount += numbers.length;
		this.CharCount += chars.length;
		this.ByteCount += bytes.length;
	}
}

/** Units read at once (an argument list has a limit). */
const StringChunk = 8192;

/** Reads values in the order they were written. */
export class CSSlotReader {
	private _number = 0;

	private _char = 0;

	private _byte = 0;

	public constructor( private _areas: FSlotView ) {
	}

	public Reset( areas: FSlotView = this._areas ): this {
		this._areas = areas;
		this._number = this._char = this._byte = 0;
		return this;
	}

	public Number(): number {
		return this._areas.Numbers[this._number++]!;
	}

	public Bool(): boolean {
		return this.Number() !== 0;
	}

	public String(): string {
		const length = this.Number();
		const chars = this._areas.Chars.subarray(
			this._char,
			this._char + length,
		);

		this._char += length;
		if ( length <= StringChunk ) {
			// one call for the whole string (no string grown unit by unit)
			return String.fromCharCode.apply(
				null,
				chars as unknown as number[],
			);
		}
		let text = "";

		for ( let at = 0; at < length; at += StringChunk ) {
			text += String.fromCharCode.apply(
				null,
				chars.subarray( at, at + StringChunk ) as unknown as number[],
			);
		}
		return text;
	}

	/** `count` numbers at once (a copy). */
	public Numbers( count: number ): Float64Array {
		const numbers = this._areas.Numbers.slice(
			this._number,
			this._number + count,
		);

		this._number += count;
		return numbers;
	}

	public Blob(): Uint8Array {
		const length = this.Number();
		const bytes = this._areas.Bytes.slice(
			this._byte,
			this._byte + length,
		);

		this._byte += length;
		return bytes;
	}

	/** A batch {@link CSSlotWriter.Append} embedded, copied out. */
	public Batch(): FStreamBatch {
		const numbers = this.Number();
		const chars = this.Number();
		const bytes = this.Number();
		const areas = this._areas;
		const batch = {
			Numbers: areas.Numbers.slice(
				this._number,
				this._number + numbers,
			),
			Chars: areas.Chars.slice( this._char, this._char + chars ),
			Bytes: areas.Bytes.slice( this._byte, this._byte + bytes ),
		};

		this._number += numbers;
		this._char += chars;
		this._byte += bytes;
		return batch;
	}

	/** An array of `read` items (its count first). */
	public Array<T>( read: () => T ): T[] {
		const items: T[] = new Array<T>( this.Number() );

		for ( let i = 0; i < items.length; i++ ) {
			items[i] = read();
		}
		return items;
	}
}

// a value's kind (MessageMapper.WriteValue in C#)
const enum EValueKind {
	Null = 0,
	Number = 1,
	Boolean = 2,
	Text = 3,
	Bytes = 4,
	Array = 5,
	Map = 6,
}

/**
 * Writes a value without a schema (a CSDataStream message, a component's fields
 * from a scene manifest): its kind, then the value - plain data (numbers,
 * booleans, strings, bytes, arrays, objects).
 */
export function WriteValue( writer: CSSlotWriter, value: unknown ): void {
	if ( value === null || value === undefined ) {
		writer.Number( EValueKind.Null );
	}
	else if ( typeof value === "boolean" ) {
		writer.Number( EValueKind.Boolean );
		writer.Bool( value );
	}
	else if ( typeof value === "string" ) {
		writer.Number( EValueKind.Text );
		writer.String( value );
	}
	else if ( value instanceof Uint8Array ) {
		writer.Number( EValueKind.Bytes );
		writer.Blob( value );
	}
	else if ( Array.isArray( value ) ) {
		writer.Number( EValueKind.Array );
		writer.Number( value.length );
		for ( const item of value ) {
			WriteValue( writer, item );
		}
	}
	else if ( typeof value === "object" ) {
		// (keys of undefined are left out, as a JSON object would)
		const entries = ( value instanceof Map
			? [...( value as Map<string, unknown> )]
			: Object.entries( value ) ).filter(
			( [, item] ) => item !== undefined,
		);

		writer.Number( EValueKind.Map );
		writer.Number( entries.length );
		for ( const [key, item] of entries ) {
			writer.String( key );
			WriteValue( writer, item );
		}
	}
	else if ( typeof value === "number" || typeof value === "bigint" ) {
		writer.Number( EValueKind.Number );
		writer.Number( Number( value ) );
	}
	else {
		throw new TypeError( `a ${ typeof value } is not plain data` );
	}
}

/** A value as WriteValue wrote it. */
export function ReadValue( r: CSSlotReader ): unknown {
	switch ( r.Number() ) {
		case EValueKind.Number: return r.Number();
		case EValueKind.Boolean: return r.Bool();
		case EValueKind.Text: return r.String();
		case EValueKind.Bytes: return r.Blob();
		case EValueKind.Array: return r.Array( () => ReadValue( r ) );
		case EValueKind.Map: return Object.fromEntries(
			r.Array( () => [ r.String(), ReadValue( r ) ] ),
		);
		default: return null;
	}
}

/** @deprecated Use FSlotView. */
export type { FSlotView as SlotView };

/** @deprecated Use FStreamBatch. */
export type { FStreamBatch as StreamBatch };

/** @deprecated Use FSlotAreas. */
export type { FSlotAreas as SlotAreas };

/** @deprecated Use CSSlotReader. */
export { CSSlotReader as SlotReader };

/** @deprecated Use CSSlotWriter. */
export { CSSlotWriter as SlotWriter };
