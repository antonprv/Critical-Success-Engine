/** Face order +X, -X, +Y, -Y, +Z, -Z. Rows are top to bottom. */
export type ProbeCubeFaces = readonly [
	Float32Array, Float32Array, Float32Array,
	Float32Array, Float32Array, Float32Array,
];

function CornerArea( x: number, y: number ): number {
	return Math.atan2( x * y, Math.hypot( x, y, 1 ) );
}

/**
 * Projects tightly packed linear RGB faces onto real spherical harmonics.
 * Coefficients are RGB triples in Three's L0/L1/L2 basis order.
 */
export function ProjectProbeRadiance(
	size: number, faces: ProbeCubeFaces, band: 1 | 2,
): Float64Array {
	const stride = size * size * 3;

	if ( !Number.isInteger( size ) || size < 1 || !Number.isSafeInteger( stride )
		|| faces.some( face => face.length !== stride ) ) {
		throw new RangeError( "Invalid probe cube dimensions" );
	}

	const coefficients = new Float64Array( band === 1 ? 12 : 27 );

	for ( const [side, pixels] of faces.entries() ) {
		for ( let row = 0; row < size; row++ ) {
			const top = ( 2 * row ) / size - 1;
			const bottom = top + 2 / size;

			for ( let column = 0; column < size; column++ ) {
				const left = ( 2 * column ) / size - 1;
				const right = left + 2 / size;
				const u = ( left + right ) / 2;
				const v = ( top + bottom ) / 2;
				const directions = [
					[1, -v, -u], [-1, -v, u], [u, 1, v],
					[u, -1, -v], [u, -v, 1], [-u, -v, -1],
				] as const;
				const [dx, dy, dz] = directions[side]!;
				const length = Math.hypot( dx, dy, dz );
				const x = dx / length,
					y = dy / length,
					z = dz / length;
				const area = CornerArea( right, bottom ) - CornerArea( left, bottom )
					- CornerArea( right, top ) + CornerArea( left, top );
				const basis = [
					0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x,
					1.092548 * x * y, 1.092548 * y * z, 0.315392 * ( 3 * z * z - 1 ),
					1.092548 * x * z, 0.546274 * ( x * x - y * y ),
				];
				const pixel = ( row * size + column ) * 3;

				for ( let i = 0; i < coefficients.length; i++ ) {
					const weight = basis[Math.floor( i / 3 )]! * area;
					coefficients[i] = coefficients[i]! + weight * pixels[pixel + i % 3]!;
				}
			}
		}
	}
	return coefficients;
}
