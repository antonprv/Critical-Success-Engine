type Point = readonly [number, number, number];

const Subtract = ( a: Point, b: Point ): Point => (
	[a[0] - b[0], a[1] - b[1], a[2] - b[2]]
);
const Cross = ( a: Point, b: Point ): Point => [
	a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
const Dot = ( a: Point, b: Point ): number => (
	a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
);

/** Each non-edge vertex must lie strictly inside every oriented edge. */
export function IsConvexFace( vertices: readonly number[] ): boolean {
	const points: Point[] = [];

	for ( let i = 0; i < vertices.length; i += 3 ) {
		points.push( [vertices[i]!, vertices[i + 1]!, vertices[i + 2]!] );
	}
	const origin = points[0]!;
	const normal = Cross(
		Subtract( points[1]!, origin ), Subtract( points[2]!, origin ),
	);
	const length = Math.hypot( ...normal );
	if ( length === 0 ) {
		return false;
	}
	const unit: Point = [normal[0] / length, normal[1] / length, normal[2] / length];
	const scale = points.reduce( ( max, point ) => (
		Math.max( max, Math.hypot( ...Subtract( point, origin ) ) )
	), 0 );
	if ( points.some( ( point ) => (
		Math.abs( Dot( Subtract( point, origin ), unit ) ) > scale * 1e-6
	) ) ) {
		return false;
	}
	return points.every( ( a, i ) => {
		const next = (i + 1) % points.length;
		const edge = Subtract( points[next]!, a );

		return points.every( ( p, j ) => (
			j === i || j === next || Dot( Cross( edge, Subtract( p, a ) ), unit ) > 0
		) );
	} );
}
