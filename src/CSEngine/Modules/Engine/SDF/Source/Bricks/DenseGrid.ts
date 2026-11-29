// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { ISdfEditWatcher } from "../Edits/EditList";
import type { CSSdfField } from "../Field/SdfField";
import { Expanded, type FSdfAabb } from "../Spatial/Aabb";
import { EncodeDistance, RANGE_SPACINGS } from "./BrickCodec";

/** Bytes per texel: distance, material, second material, mix and layer. */
export const TexelBytes = 4;

/**
 * A dense grid of the field over one box (sdf-design.md 15, M0): four bytes per
 * texel - the distance (R, as the bricks encode it, but with a wider range
 * so rays take long steps through empty space), the material pair (G, B)
 * and, in A, how much of the second (5 bits) and the layer (3 bits).
 * Texel i sits at the center of cell i, so the hardware filter reads it at
 * uvw = (p - min) / size with no half-texel offset. An edit re-samples only
 * the texels within its reach.
 *
 * The prototype the bricks replace: simple and exact, but its memory grows
 * with the cube of the resolution.
 */
export class CSDenseSdfGrid {
	/** Texels along each axis. */
	public readonly Resolution: Readonly<[ number, number, number ]>;

	/** World size of a texel. */
	public readonly Spacing: number;

	/** Lowest corner and size of the covered box (whole texels). */
	public readonly Min: Readonly<[ number, number, number ]>;

	public readonly Size: Readonly<[ number, number, number ]>;

	/**
	 * Per texel (x fastest): distance, material, second material, then the mix
	 * (5 bits) and the layer (3 bits). Only Slices' z range is stored.
	 * Resolution, Min and Size describe the whole box.
	 */
	public readonly Data: Uint8Array;

	/** Encoded range in texels on each side of the surface. */
	public readonly RangeSpacings: number;

	/**
	 * Grows whenever Refresh wrote anything (what follows the grid compares).
	 */
	public Version = 0;

	/**
	 * The slices (z) the last Refresh wrote, first to last: none when the last
	 * is below the first.
	 */
	public readonly Written: [ number, number ] = [ 0, -1 ];

	/** Inclusive XYZ texel bounds written by the last Refresh. */
	public readonly WrittenBox = new Int32Array( [ 0, 0, 0, -1, -1, -1 ] );

	private readonly _changes: ISdfEditWatcher;

	/**
	 * Clipped texel bounds for a bounded dirty batch, reused between updates.
	 */
	private readonly _dirtyBounds = new Int32Array( 64 * 6 );

	/** Global z slices owned by this grid (the default owns the whole box). */
	public readonly Slices: Readonly<[ number, number ]>;

	/**
	 * @param texels Texels along the box's longest axis; the others get as
	 * many as fit the same spacing.
	 * @param seed Owned bytes for the current field; skips initial sampling.
	 * @param slices Inclusive global z range owned by this grid.
	 */
	public constructor(
		public readonly Field: CSSdfField,
		bounds: FSdfAabb,
		texels: number,
		rangeSpacings = 8,
		seed?: Uint8Array,
		slices?: Readonly<[ number, number ]>,
	) {
		const sx = bounds[3]! - bounds[0]!;
		const sy = bounds[4]! - bounds[1]!;
		const sz = bounds[5]! - bounds[2]!;
		const h = FMath.Max( sx, FMath.Max( sy, sz ) ) / texels;
		const nx = FMath.Max( 1, FMath.Ceil( sx / h - 1e-9 ) );
		const ny = FMath.Max( 1, FMath.Ceil( sy / h - 1e-9 ) );
		const nz = FMath.Max( 1, FMath.Ceil( sz / h - 1e-9 ) );

		this.Spacing = h;
		this.RangeSpacings = rangeSpacings;
		this.Resolution = [ nx, ny, nz ];
		this.Min = [ bounds[0]!, bounds[1]!, bounds[2]! ];
		this.Size = [ nx * h, ny * h, nz * h ];
		this.Slices = slices ?? [ 0, nz - 1 ];
		const [ first, last ] = this.Slices;

		if ( first < 0 || last >= nz || last < first
			|| !Number.isInteger( first ) || !Number.isInteger( last ) ) {
			throw new Error( "The volume slices are invalid" );
		}
		const length = nx * ny * ( last - first + 1 ) * TexelBytes;

		if ( seed && seed.length !== length ) {
			throw new Error( "The volume seed has the wrong size" );
		}
		this.Data = seed ?? new Uint8Array( length );
		this._changes = Field.Edits.Watch();
		if ( !seed ) {
			this.SampleInternal( 0, 0, 0, nx - 1, ny - 1, nz - 1 );
		}
	}

	/** World distance a byte of 0 or 255 stands for. */
	public get Range(): number {
		return this.RangeSpacings * this.Spacing;
	}

	/**
	 * Re-samples what the edits changed since the last call; returns how
	 * many texels were written (0: nothing to upload).
	 */
	public Refresh(): number {
		let written = 0;

		this.Written[0] = this.Resolution[2];
		this.Written[1] = -1;
		for ( let axis = 0; axis < 3; axis++ ) {
			this.WrittenBox[axis] = this.Resolution[axis]!;
			this.WrittenBox[axis + 3] = -1;
		}
		const boxes = this._changes.Take();
		// Bound comparison work for burst/editor batches; those keep the
		// original sampling path instead of scanning a quadratic tail.
		const scanEnd = boxes.length <= 64 ? boxes.length : 0;

		for ( let index = 0; index < scanEnd; index++ ) {
			this.TexelBoundsInternal(
				Expanded( boxes[index]!, this.Range + this.Spacing ),
				this._dirtyBounds,
				index * 6,
			);
		}

		for ( let index = 0; index < boxes.length; index++ ) {
			const box = boxes[index]!;
			let repeated = false;

			// An update/fold can report the same reach more than once.
			// Retain its last occurrence so overlapping regions still write
			// in their original order. Distinct regions are never merged.
			for ( let next = index + 1; next < scanEnd; next++ ) {
				if ( SameBox( box, boxes[next]! ) ) {
					repeated = true;
					break;
				}
			}
			if ( repeated ) {
				continue;
			}
			if ( scanEnd > 0 ) {
				const at = index * 6;
				const bounds = this._dirtyBounds;

				written += this.SampleInternal(
					bounds[at]!,
					bounds[at + 1]!,
					bounds[at + 2]!,
					bounds[at + 3]!,
					bounds[at + 4]!,
					bounds[at + 5]!,
					index + 1,
					scanEnd,
				);
			} else {
				written += this.SampleBoxInternal(
					Expanded( box, this.Range + this.Spacing ),
				);
			}
		}
		if ( written > 0 ) {
			this.Version++;
		}
		return written;
	}

	/** Stops following the edit list. */
	public Dispose(): void {
		this._changes.Stop();
	}

	/** Re-samples the texels inside a world box; returns how many. */
	private SampleBoxInternal( box: FSdfAabb ): number {
		const bounds = this._dirtyBounds;

		this.TexelBoundsInternal( box, bounds, 0 );
		return this.SampleInternal( bounds[0]!, bounds[1]!, bounds[2]!,
			bounds[3]!, bounds[4]!, bounds[5]! );
	}

	private TexelBoundsInternal( box: FSdfAabb, target: Int32Array, at: number ): void {
		const [ nx, ny, nz ] = this.Resolution;
		const Lo = ( axis: number, n: number ): number => FMath.Min(
			n,
			FMath.Max(
				0,
				FMath.Ceil(
					( box[axis]! - this.Min[axis]! ) / this.Spacing - 0.5,
				),
			),
		);
		const Hi = ( axis: number, n: number ): number => FMath.Max(
			-1,
			FMath.Min(
				n - 1, FMath.Floor(
					( box[axis + 3]! - this.Min[axis]! ) / this.Spacing - 0.5,
				),
			),
		);

		target[at] = Lo( 0, nx );
		target[at + 1] = Lo( 1, ny );
		target[at + 2] = Lo( 2, nz );
		target[at + 3] = Hi( 0, nx );
		target[at + 4] = Hi( 1, ny );
		target[at + 5] = Hi( 2, nz );
	}

	private SampleInternal(
		x0: number,
		y0: number,
		z0: number,
		x1: number,
		y1: number,
		z1: number,
		skipStart = 0,
		skipEnd = 0,
	): number {
		if ( x0 > x1 || y0 > y1 || z0 > z1 ) {
			return 0;
		}
		const first = FMath.Max( z0, this.Slices[0] );
		const last = FMath.Min( z1, this.Slices[1] );

		if ( first > last ) {
			return 0;
		}

		const h = this.Spacing;
		const [ mx, my, mz ] = this.Min;

		this.Written[0] = FMath.Min( this.Written[0], first );
		this.Written[1] = FMath.Max( this.Written[1], last );
		const box = this.WrittenBox;

		box[0] = FMath.Min( box[0]!, x0 );
		box[1] = FMath.Min( box[1]!, y0 );
		box[2] = FMath.Min( box[2]!, first );
		box[3] = FMath.Max( box[3]!, x1 );
		box[4] = FMath.Max( box[4]!, y1 );
		box[5] = FMath.Max( box[5]!, last );
		const [ nx, ny ] = this.Resolution;
		const range = this.Range;
		const field = this.Field;
		// the edits that reach this part, within the encoded range
		const program = field.Compile(
			field.Edits.Candidates( Expanded( Float64Array.of(
				mx + x0 * h,
				my + y0 * h,
				mz + z0 * h,
				mx + ( x1 + 1 ) * h,
				my + ( y1 + 1 ) * h,
				mz + ( z1 + 1 ) * h,
			), range ) ),
		);

		program.Detail = h;
		// EncodeDistance clamps at RANGE_SPACINGS spacings: scale the
		// spacing so the clamp lands at this grid's range
		const unit = range / RANGE_SPACINGS;
		let written = 0;

		// Compile the original region before clipping work to our z partition:
		// all partitions retain the sequential sampler's candidate program.
		for ( let z = first; z <= last; z++ ) {
			const wz = mz + ( z + 0.5 ) * h;

			for ( let y = y0; y <= y1; y++ ) {
				const wy = my + ( y + 0.5 ) * h;
				let x = x0;

				while ( x <= x1 ) {
					let through = x;
					let until = x1 + 1;

					// Keep each region's original candidate program. Only omit
					// texels a later region overwrites, preserving its last
					// writer.
					for ( let next = skipStart; next < skipEnd; next++ ) {
						const at = next * 6;
						const bounds = this._dirtyBounds;

						if ( y < bounds[at + 1]! || y > bounds[at + 4]!
							|| z < bounds[at + 2]! || z > bounds[at + 5]! ) {
							continue;
						}
						if ( bounds[at]! <= x ) {
							through = FMath.Max( through, bounds[at + 3]! + 1 );
						} else {
							until = FMath.Min( until, bounds[at]! );
						}
					}
					if ( through > x ) {
						x = through;
						continue;
					}
					let at = ( x + y * nx
						+ ( z - this.Slices[0] ) * nx * ny ) * TexelBytes;

					written += until - x;
					for ( ; x < until; x++ ) {
						const d = program.Distance(
							mx + ( x + 0.5 ) * h,
							wy,
							wz,
						);

						this.Data[at] = EncodeDistance( d, unit );
						this.Data[at + 1] = program.LastMaterial & 0xff;
						this.Data[at + 2] = program.LastMaterialB & 0xff;
						// the mix in 5 bits, the layer in 3
						this.Data[at + 3] = ( Math.round(
							program.LastMix * 31,
						) << 3 ) | ( program.LastLayer & 7 );
						at += TexelBytes;
					}
				}
			}
		}
		return written;
	}
}

/** Exact bounds only: nearby regions can have different candidate programs. */
function SameBox( a: FSdfAabb, b: FSdfAabb ): boolean {
	for ( let axis = 0; axis < 6; axis++ ) {
		if ( a[axis] !== b[axis] ) {
			return false;
		}
	}
	return true;
}

/** @deprecated Use CSDenseSdfGrid. */
export { CSDenseSdfGrid as DenseSdfGrid };
