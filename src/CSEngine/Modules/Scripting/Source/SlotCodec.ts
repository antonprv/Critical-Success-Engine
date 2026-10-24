// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// How a contract call's values lie in memory both runtimes share: three typed
// areas, each with its own cursor - numbers (Float64Array: int, float, double,
// bool, counts and lengths), the UTF-16 units of strings (Uint16Array) and raw
// bytes (Uint8Array). The fields go in the order the contract declares them, no
// type tags, no names: the generated code on each side knows the layout
// (CSharp/Bridge/SlotCodec.cs reads and writes the same areas as Span<double>,
// Span<char>, Span<byte>). Nothing is encoded or parsed - values are written
// and read by index.
//   int, float, double: a number; bool: a number (1 or 0);
//   string: its length (a number) and its units; bytes: length and the bytes;
//   vec3, quat: 3 and 4 numbers (the generated code makes the Vec3 and Quat);
//   an array: its count (a number) and its items;
//   a nullable value: a number (1 there, 0 null) before it.

/** Where a writer puts its values: the three areas, which may grow. */
export interface SlotAreas {
	Numbers: Float64Array;
	Chars: Uint16Array;
	Bytes: Uint8Array;
	/**
	 * Room for at least `count` items in an area (what was written stays);
	 * the areas are asked again after.
	 */
	Grow( area: "Numbers" | "Chars" | "Bytes", count: number ): void;
}

/** Areas of their own, in this realm (a fallback, and tests). */
export function LocalAreas(): SlotAreas {
	const areas: SlotAreas = {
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
export class SlotWriter {
	/** How many numbers, units and bytes were written. */
	public NumberCount = 0;

	public CharCount = 0;

	public ByteCount = 0;

	public constructor( public Areas: SlotAreas ) {
	}

	public Reset( areas: SlotAreas = this.Areas ): this {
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
}

/** Units read at once (an argument list has a limit). */
const StringChunk = 8192;

/** Reads values in the order they were written. */
export class SlotReader {
	private _number = 0;

	private _char = 0;

	private _byte = 0;

	public constructor( private _areas: SlotAreas ) {
	}

	public Reset( areas: SlotAreas = this._areas ): this {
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

	/** An array of `read` items (its count first). */
	public Array<T>( read: () => T ): T[] {
		const items: T[] = new Array<T>( this.Number() );

		for ( let i = 0; i < items.length; i++ ) {
			items[i] = read();
		}
		return items;
	}
}
