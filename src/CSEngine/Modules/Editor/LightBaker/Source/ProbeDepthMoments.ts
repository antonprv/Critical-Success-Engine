export const ProbeDepthResolution = 8;

/** Converts cube readback to interleaved normalized first and second depth moments. */
export function ProbeDepthMoments(
	size: number, faces: readonly { albedo: Uint8Array; normalDistance: Uint8Array; }[],
): Float32Array {
	if ( !Number.isInteger( size ) || size < 1 || faces.length !== 6
		|| faces.some( face => face.albedo.length !== size * size * 4
			|| face.normalDistance.length !== face.albedo.length ) ) {
		throw new RangeError( "Invalid probe depth cube" );
	}
	const width = ProbeDepthResolution;
	const moments = new Float32Array( width * width * 2 );
	for ( let row = 0; row < width; row++ ) {
		for ( let column = 0; column < width; column++ ) {
			const offset = (row * width + column) * 2;
			for ( const dy of [0.25, 0.75] ) {
				for ( const dx of [0.25, 0.75] ) {
					const depth = CubeDepth( (column + dx) * 2 / width - 1,
						(row + dy) * 2 / width - 1, size, faces );
					moments[offset] = moments[offset]! + depth / 4;
					moments[offset + 1] = moments[offset + 1]! + depth * depth / 4;
				}
			}
		}
	}
	return moments;
}

function CubeDepth(
	x: number, y: number, size: number, faces: Parameters<typeof ProbeDepthMoments>[1],
): number {
	const z = 1 - Math.abs( x ) - Math.abs( y );
	if ( z < 0 ) {
		[x, y] = [(1 - Math.abs( y )) * (x < 0 ? -1 : 1),
			(1 - Math.abs( x )) * (y < 0 ? -1 : 1)];
	}
	const ax = Math.abs( x ), ay = Math.abs( y ), az = Math.abs( z );
	let side: number, u: number, v: number;
	if ( ax >= ay && ax >= az ) {
		side = x >= 0 ? 0 : 1;
		u = -z / x;
		v = -y / ax;
	} else if ( ay >= az ) {
		side = y >= 0 ? 2 : 3;
		u = x / ay;
		v = z / y;
	} else {
		side = z >= 0 ? 4 : 5;
		u = x / z;
		v = -y / az;
	}
	const column = Math.min( size - 1, Math.floor( (u + 1) * size / 2 ) );
	const row = Math.min( size - 1, Math.floor( (v + 1) * size / 2 ) );
	const alpha = (row * size + column) * 4 + 3;
	const face = faces[side]!;
	return face.albedo[alpha] ? face.normalDistance[alpha]! / 255 : 1;
}
