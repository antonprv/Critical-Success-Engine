// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** One slot: current matrix, previous matrix, colour, ids. 160 bytes. */
export const GpuInstanceFloats = 40;

/** A changed span of {@link GpuInstanceTable.Data}, in floats. */
export interface GpuInstanceDirty {
	Start: number;
	Count: number;
}

/**
 * Every drawable in one array, indexed by its slot (Wicked's instance table).
 * A second write keeps the previous matrix for motion. Only the changed
 * span is uploaded. The draw path still uses per-pool matrices; this is the
 * table those uploads move into.
 */
export class GpuInstanceTable {
	private _data: Float32Array;

	private _written: Uint8Array;

	private _lo = Number.POSITIVE_INFINITY;

	private _hi = -1;

	public constructor( capacity = 16 ) {
		this._data = new Float32Array( capacity * GpuInstanceFloats );
		this._written = new Uint8Array( capacity );
	}

	public get Capacity(): number {
		return this._written.length;
	}

	/** The packed slots. Stable until the table grows. */
	public get Data(): Float32Array {
		return this._data;
	}

	public Ensure( slot: number ): void {
		if ( slot < this._written.length ) {
			return;
		}
		let capacity = this._written.length;

		while ( capacity <= slot ) {
			capacity *= 2;
		}
		const data = new Float32Array( capacity * GpuInstanceFloats );
		const written = new Uint8Array( capacity );

		data.set( this._data );
		written.set( this._written );
		this._data = data;
		this._written = written;
	}

	/**
	 * Slot `slot`: 16 matrix floats, RGB, material id, bounding radius.
	 * The first write copies the matrix into the previous one.
	 */
	public Write(
		slot: number,
		matrix: ArrayLike<number>,
		color: ArrayLike<number>,
		materialId: number,
		radius: number,
	): void {
		this.Ensure( slot );
		const base = slot * GpuInstanceFloats;
		const data = this._data;
		const first = this._written[slot] !== 1;

		if ( !first ) {
			data.copyWithin( base + 16, base, base + 16 );
		}
		for ( let i = 0; i < 16; i++ ) {
			data[base + i] = matrix[i]!;
		}
		if ( first ) {
			this._written[slot] = 1;
			data.copyWithin( base + 16, base, base + 16 );
		}
		data[base + 32] = color[0]!;
		data[base + 33] = color[1]!;
		data[base + 34] = color[2]!;
		data[base + 35] = 1;
		data[base + 36] = materialId;
		data[base + 37] = radius;
		if ( slot < this._lo ) {
			this._lo = slot;
		}
		if ( slot > this._hi ) {
			this._hi = slot;
		}
	}

	/** Floats to upload since the last clear, or null when nothing changed. */
	public Dirty(): GpuInstanceDirty | null {
		if ( this._lo > this._hi ) {
			return null;
		}
		return {
			Start: this._lo * GpuInstanceFloats,
			Count: ( this._hi - this._lo + 1 ) * GpuInstanceFloats,
		};
	}

	public ClearDirty(): void {
		this._lo = Number.POSITIVE_INFINITY;
		this._hi = -1;
	}
}
