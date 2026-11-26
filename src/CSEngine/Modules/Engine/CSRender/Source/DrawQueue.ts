// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * One draw key in two uint32s, then a radix sort of the indices.
 * Opaque: pipeline, mesh, LOD, then distance. Transparent: distance
 * first (farther first) and after every opaque key. No objects.
 */
export class DrawQueue {
	private _hi = new Uint32Array( 16 );

	private _lo = new Uint32Array( 16 );

	private _order = new Uint32Array( 16 );

	private _scratch = new Uint32Array( 16 );

	private readonly _hist = new Uint32Array( 256 );

	private _count = 0;

	public get Count(): number {
		return this._count;
	}

	/** Submission i draws the item `Order[i]`. */
	public get Order(): Uint32Array {
		return this._order;
	}

	public Clear(): void {
		this._count = 0;
	}

	public Push(
		pipeline: number,
		mesh: number,
		lod: number,
		distance: number,
		transparent: boolean,
	): void {
		this.EnsureInternal( this._count + 1 );
		const at = this._count;
		const dist = Math.min( 0xffff, Math.max( 0, distance | 0 ) );

		if ( transparent ) {
			this._hi[at] = 0x80000000
				| ( ( 0xffff - dist ) << 8 )
				| ( lod & 0xff );
			this._lo[at] = ( ( pipeline & 0xffff ) << 16 )
				| ( mesh & 0xffff );
		} else {
			this._hi[at] = ( ( pipeline & 0xffff ) << 16 )
				| ( mesh & 0xffff );
			this._lo[at] = ( ( lod & 0xff ) << 24 )
				| dist;
		}
		this._count = at + 1;
	}

	public Sort(): void {
		const count = this._count;
		const order = this._order;

		for ( let i = 0; i < count; i++ ) {
			order[i] = i;
		}
		let from = order;
		let to = this._scratch;

		for ( let pass = 0; pass < 8; pass++ ) {
			const shift = ( pass & 3 ) << 3;
			const keys = pass < 4 ? this._lo : this._hi;

			this.PassInternal( keys, shift, from, to, count );
			const next = from;

			from = to;
			to = next;
		}
	}

	/**
	 * Where each run of the same pipeline, mesh and LOD starts in
	 * {@link DrawQueue.Order}. `starts` receives those indexes.
	 */
	public Runs( starts: Uint32Array ): number {
		const count = this._count;

		if ( count === 0 ) {
			return 0;
		}
		let runs = 0;
		let previous = -1;

		for ( let i = 0; i < count; i++ ) {
			const index = this._order[i]!;

			if ( previous < 0 || !this.SameInternal( previous, index ) ) {
				if ( runs < starts.length ) {
					starts[runs] = i;
				}
				runs++;
				previous = index;
			}
		}
		return runs;
	}

	private SameInternal( left: number, right: number ): boolean {
		const hiL = this._hi[left]!;
		const hiR = this._hi[right]!;
		const transparent = ( hiL >>> 31 ) === 1;

		if ( transparent !== ( ( hiR >>> 31 ) === 1 ) ) {
			return false;
		}
		if ( transparent ) {
			return ( hiL & 0xff ) === ( hiR & 0xff )
				&& this._lo[left] === this._lo[right];
		}
		return hiL === hiR
			&& ( this._lo[left]! >>> 24 ) === ( this._lo[right]! >>> 24 );
	}

	private EnsureInternal( needed: number ): void {
		if ( needed <= this._hi.length ) {
			return;
		}
		let size = this._hi.length;

		while ( size < needed ) {
			size *= 2;
		}
		const hi = new Uint32Array( size );
		const lo = new Uint32Array( size );
		const order = new Uint32Array( size );
		const scratch = new Uint32Array( size );

		hi.set( this._hi );
		lo.set( this._lo );
		order.set( this._order );
		scratch.set( this._scratch );
		this._hi = hi;
		this._lo = lo;
		this._order = order;
		this._scratch = scratch;
	}

	private PassInternal(
		keys: Uint32Array,
		shift: number,
		from: Uint32Array,
		to: Uint32Array,
		count: number,
	): void {
		const hist = this._hist;

		hist.fill( 0 );
		for ( let i = 0; i < count; i++ ) {
			const digit = ( keys[from[i]!]! >>> shift ) & 255;

			hist[digit]!++;
		}
		let sum = 0;

		for ( let digit = 0; digit < 256; digit++ ) {
			const amount = hist[digit]!;

			hist[digit] = sum;
			sum += amount;
		}
		for ( let i = 0; i < count; i++ ) {
			const index = from[i]!;
			const digit = ( keys[index]! >>> shift ) & 255;

			to[hist[digit]!] = index;
			hist[digit]!++;
		}
	}
}
