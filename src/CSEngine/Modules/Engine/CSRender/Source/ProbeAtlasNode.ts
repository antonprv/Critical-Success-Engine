import { context, float, normalWorld, positionWorld, texture, vec2, vec3, vec4 } from "three/tsl";
import type { DataTexture, Node, NodeMaterial, Vector3 } from "three/webgpu";

/** Reads a coefficient texel at its center, returning signed RGB and binary validity. */
export function ProbeAtlasNode(
	atlas: DataTexture, column: number | Node<"float">, row: number | Node<"float">, signedRange?: number,
) {
	const { width, height } = atlas.image;
	const texel = texture( atlas, vec2( column, row ).add( 0.5 ).div( vec2( width, height ) ) );
	if ( signedRange === undefined ) return texel;
	const coefficient = texel.rgb.mul( 255 ).sub( 128 ).div( 127 )
		.mul( texel.a ).mul( signedRange );
	return vec4( coefficient, texel.a.greaterThan( 0 ).select( 1, 0 ) );
}

/** Trilinear interpolation of one signed SH coefficient in probe-cell coordinates. */
export function InterpolateProbeAtlasNode(
	atlas: DataTexture, size: readonly [number, number, number], band: 1 | 2,
	position: Node<"vec3">, coefficient: number, signedRange?: number,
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
				const weight = (x ? fraction.x : fraction.x.oneMinus())
					.mul( y ? fraction.y : fraction.y.oneMinus() )
					.mul( z ? fraction.z : fraction.z.oneMinus() ).mul( texel.a );
				sum = sum.add( texel.rgb.mul( weight ) );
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
) {
	const { x, y, z } = normal;
	const weights: Node<"float">[] = [
		float( 0.886227 ), y.mul( 1.023328 ), z.mul( 1.023328 ), x.mul( 1.023328 ),
	];
	if ( band === 2 ) {
		weights.push(
			x.mul( y ).mul( 0.858086 ),
			y.mul( z ).mul( 0.858086 ),
			z.mul( z ).mul( 0.743125 ).sub( 0.247708 ),
			x.mul( z ).mul( 0.858086 ),
			x.mul( x ).sub( y.mul( y ) ).mul( 0.429043 ),
		);
	}
	let irradiance: Node<"vec3"> = vec3( 0 );
	for ( const [index, weight] of weights.entries() ) {
		const coefficient = InterpolateProbeAtlasNode( atlas, size, band, position, index, signedRange );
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
	},
): void {
	if ( field.spacing.toArray().some( value => !Number.isFinite( value ) || value <= 0 ) ) {
		throw new RangeError( "Probe spacing must be finite and positive" );
	}
	const position = positionWorld.sub( vec3( field.origin ) ).div( vec3( field.spacing ) );
	material.contextNode = context( {
		...(material.contextNode?.value as Record<string, unknown> | undefined),
		getGI: () => ("lightMap" in material && material.lightMap) ? null : ProbeFieldIrradianceNode(
			atlas, field.size, field.band, position, normalWorld.normalize(), field.signedRange,
		),
	} );
	material.needsUpdate = true;
}
