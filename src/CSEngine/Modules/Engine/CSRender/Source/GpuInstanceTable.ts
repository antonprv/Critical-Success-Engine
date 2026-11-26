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
 * Previous matrices belong to the last completed render frame. Writes and
 * shader warm-up do not advance that history. Only changed spans upload.
 */
export class GpuInstanceTable {
	private _data: Float32Array;

	private _written: Uint8Array;

	private _pending: Uint8Array;

	private _slots: Uint32Array;

	private _count = 0;

	private _lo = Number.POSITIVE_INFINITY;

	private _hi = -1;

	public constructor( capacity = 16 ) {
		this._data = new Float32Array( capacity * GpuInstanceFloats );
		this._written = new Uint8Array( capacity );
		this._pending = new Uint8Array( capacity );
		this._slots = new Uint32Array( capacity );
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
		const pending = new Uint8Array( capacity );
		const slots = new Uint32Array( capacity );

		data.set( this._data );
		written.set( this._written );
		pending.set( this._pending );
		slots.set( this._slots );
		this._data = data;
		this._written = written;
		this._pending = pending;
		this._slots = slots;
	}

	/** A new occupant must not inherit another entity's motion. */
	public Reset( slot: number ): void {
		this.Ensure( slot );
		this._written[slot] = 0;
	}

	/** Moves disjoint pool ranges, retaining their frame history. */
	public Relocate( source: number, target: number, count: number ): void {
		this.Ensure( target + count - 1 );
		this._data.copyWithin(
			target * GpuInstanceFloats,
			source * GpuInstanceFloats,
			( source + count ) * GpuInstanceFloats,
		);
		this._written.copyWithin( target, source, source + count );
		for ( let i = 0; i < count; i++ ) {
			if ( this._pending[source + i] === 1 ) {
				this.TrackInternal( target + i );
			}
			this._written[source + i] = 0;
			this.TouchInternal( target + i );
		}
	}

	/**
	 * After a successful scene draw, retain its matrices for the next frame.
	 * Publish these changes at the next preparation, even if no pose changed.
	 * All passes in one draw see the same pair; compilation never calls this.
	 */
	public AdvanceFrame(): void {
		for ( let i = 0; i < this._count; i++ ) {
			const slot = this._slots[i]!;

			this._pending[slot] = 0;
			if ( this._written[slot] !== 1 ) {
				continue;
			}
			const base = slot * GpuInstanceFloats;

			this._data.copyWithin( base + 16, base, base + 16 );
			this.TouchInternal( slot );
		}
		this._count = 0;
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

		for ( let i = 0; i < 16; i++ ) {
			if ( !first && data[base + i] !== Math.fround( matrix[i]! ) ) {
				this.TrackInternal( slot );
			}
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
		this.TouchInternal( slot );
	}

	private TrackInternal( slot: number ): void {
		if ( this._pending[slot] === 0 ) {
			this._pending[slot] = 1;
			this._slots[this._count++] = slot;
		}
	}

	private TouchInternal( slot: number ): void {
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
