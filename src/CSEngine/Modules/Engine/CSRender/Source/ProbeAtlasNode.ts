import { context, float, normalWorld, positionWorld, texture, vec2, vec3, vec4 } from "three/tsl";
import type { DataTexture, Node, NodeMaterial, Vector3 } from "three/webgpu";

type ProbeVisibility = ( cell: Node<"vec3"> ) => Node<"float">;

function ProbeVisibilityNode(
	atlas: DataTexture, position: Node<"vec3">, spacing: Vector3, rows: number, far: number,
): ProbeVisibility {
	return cell => {
		const delta = position.sub( cell ).mul( vec3( spacing ) );
		const norm = delta.abs().dot( vec3( 1 ) );
		const direction = delta.div( norm.max( 1e-8 ) );
		const signX = direction.x.lessThan( 0 ).select( -1, 1 );
		const signY = direction.y.lessThan( 0 ).select( -1, 1 );
		const folded = vec2( direction.y.abs().oneMinus()
			.mul( signX ),
		direction.x.abs().oneMinus()
			.mul( signY ) );
		const oct = direction.z.lessThan( 0 ).select( folded, direction.xy );
		const pixel = oct.add( 1 ).mul( 4 )
			.floor()
			.clamp( 0, 7 );
		const tile = vec2( cell.x, cell.y.add( cell.z.mul( rows ) ) ).mul( 8 );
		const packed = texture( atlas, tile.add( pixel ).add( 0.5 )
			.div( vec2( atlas.image.width, atlas.image.height ) ) );
		const mean = packed.r.mul( 256 ).add( packed.g )
			.div( 257 );
		const second = packed.b.mul( 256 ).add( packed.a )
			.div( 257 );
		const variance = second.sub( mean.mul( mean ) ).max( 0 );
		const excess = delta.length().div( far )
			.sub( mean )
			.sub( 1 / 255 )
			.max( 0 );

		return excess.equal( 0 ).select( 1,
			variance.div( variance.add( excess.mul( excess ) ).max( 1e-10 ) ) );
	};
}

/** Reads a coefficient texel at its center, returning signed RGB and binary validity. */
export function ProbeAtlasNode(
	atlas: DataTexture, column: number | Node<"float">, row: number | Node<"float">, signedRange?: number,
) {
	const { width, height } = atlas.image;
	const texel = texture( atlas, vec2( column, row ).add( 0.5 )
		.div( vec2( width, height ) ) );

	if ( signedRange === undefined ) {
		return texel;
	}
	const coefficient = texel.rgb.mul( 255 ).sub( 128 )
		.div( 127 )
		.mul( texel.a )
		.mul( signedRange );

	return vec4( coefficient, texel.a.greaterThan( 0 ).select( 1, 0 ) );
}

/** Trilinear interpolation of one signed SH coefficient in probe-cell coordinates. */
export function InterpolateProbeAtlasNode(
	atlas: DataTexture, size: readonly [number, number, number], band: 1 | 2,
	position: Node<"vec3">, coefficient: number, signedRange?: number,
	visibility?: ProbeVisibility,
) {
	const [width, height, depth] = size;
	const count = band === 1 ? 4 : 9;

	if ( !Number.isInteger( coefficient ) || coefficient < 0 || coefficient >= count ) {
		throw new RangeError( "Invalid probe coefficient index" );
	}
	const maximum = vec3( width - 1, height - 1, depth - 1 );
	const point = position.clamp( vec3( 0 ), maximum );
	const base = point.floor();
	const fraction = point.sub( base );
	let sum: Node<"vec3"> = vec3( 0 );
	let total: Node<"float"> = float( 0 );

	for ( const z of [0, 1] ) {
		for ( const y of [0, 1] ) {
			for ( const x of [0, 1] ) {
				const cell = base.add( vec3( x, y, z ) ).min( maximum );
				const texel = ProbeAtlasNode(
					atlas, cell.x.mul( count ).add( coefficient ),
					cell.y.add( cell.z.mul( height ) ), signedRange,
				);
				const weight = ( x ? fraction.x : fraction.x.oneMinus() )
					.mul( y ? fraction.y : fraction.y.oneMinus() )
					.mul( z ? fraction.z : fraction.z.oneMinus() )
					.mul( texel.a );
				const visible = visibility ? weight.mul( visibility( cell ) ) : weight;
				sum = sum.add( texel.rgb.mul( visible ) );
				total = total.add( weight );
			}
		}
	}
	const inside = position.greaterThanEqual( vec3( 0 ) ).all()
		.and( position.lessThanEqual( maximum ).all() );
	const active = inside.and( total.greaterThan( 0 ) );

	return active.select( sum.div( total.greaterThan( 0 ).select( total, 1 ) ), vec3( 0 ) );
}


/** Evaluates cosine-convolved SH at a probe-cell position and a unit world normal. */
export function ProbeFieldIrradianceNode(
	atlas: DataTexture, size: readonly [number, number, number], band: 1 | 2,
	position: Node<"vec3">, normal: Node<"vec3">, signedRange?: number,
	visibility?: ProbeVisibility,
) {
	const { x, y, z } = normal;
	const weights: Node<"float">[] = [
		float( 0.886227 ), y.mul( 1.023328 ), z.mul( 1.023328 ), x.mul( 1.023328 ),
	];

	if ( band === 2 ) {
		weights.push(
			x.mul( y ).mul( 0.858086 ),
			y.mul( z ).mul( 0.858086 ),
			z.mul( z ).mul( 0.743125 )
				.sub( 0.247708 ),
			x.mul( z ).mul( 0.858086 ),
			x.mul( x ).sub( y.mul( y ) )
				.mul( 0.429043 ),
		);
	}
	let irradiance: Node<"vec3"> = vec3( 0 );

	for ( const [index, weight] of weights.entries() ) {
		const coefficient = InterpolateProbeAtlasNode( atlas, size, band, position, index, signedRange, visibility );
		irradiance = irradiance.add( coefficient.mul( weight ) );
	}
	return irradiance.max( vec3( 0 ) );
}

/** Opts a lit node material into diffuse probe lighting in world space. */
export function BindProbeField(
	material: NodeMaterial, atlas: DataTexture,
	field: {
		readonly size: readonly [number, number, number];
		readonly band: 1 | 2;
		readonly origin: Vector3;
		readonly spacing: Vector3;
		readonly signedRange?: number;
		readonly visibility?: { readonly atlas: DataTexture; readonly far: number; };
	},
): void {
	if ( field.spacing.toArray().some( value => !Number.isFinite( value ) || value <= 0 ) ) {
		throw new RangeError( "Probe spacing must be finite and positive" );
	}
	const position = positionWorld.sub( vec3( field.origin ) ).div( vec3( field.spacing ) );
	const visibility = field.visibility && ProbeVisibilityNode(
		field.visibility.atlas, position, field.spacing, field.size[1], field.visibility.far,
	);
	material.contextNode = context( {
		...( material.contextNode?.value as Record<string, unknown> | undefined ),
		getGI: () => ( "lightMap" in material && material.lightMap ) ? null : ProbeFieldIrradianceNode(
			atlas, field.size, field.band, position, normalWorld.normalize(), field.signedRange, visibility,
		),
	} );
	material.needsUpdate = true;
}
