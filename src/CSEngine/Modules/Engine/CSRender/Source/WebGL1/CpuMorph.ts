// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BufferAttribute,
	type InterleavedBufferAttribute,
	type Mesh,
	type Object3D,
} from "three/webgpu";

// Morph targets on WebGL1: three.js keeps them in an array texture read by
// vertex index - neither is in GLSL ES 1.00 - so here the positions and
// normals are blended on the CPU when the weights change, and the material
// sees a plain mesh (the morph attributes taken off its own geometry copy).

type Attribute = BufferAttribute | InterleavedBufferAttribute;

interface Blended {
	/** The base values, and each target's. */
	Base: Float32Array;
	Targets: Float32Array[];
	/** The geometry's attribute the blend is written into. */
	Out: BufferAttribute;
}

interface Morphing {
	Parts: Blended[];
	/** glTF's way: a target is a difference from the base. */
	Relative: boolean;
	/** The weights last blended with. */
	Weights: number[];
}

const Morphings = new WeakMap<Mesh, Morphing | null>();

/**
 * Blends the morph targets of the meshes under `root` whose weights changed.
 */
export function CpuMorph( root: Object3D ): void {
	root.traverse( ( child ) => {
		const mesh = child as Mesh;
		const weights = mesh.morphTargetInfluences;

		if ( !weights ) {
			return;
		}
		const morphing = Morphings.has( mesh )
			? Morphings.get( mesh )!
			: Take( mesh );

		if ( !morphing || Same( weights, morphing.Weights ) ) {
			return;
		}
		morphing.Weights = [ ...weights ];
		for ( const part of morphing.Parts ) {
			Blend( part, weights, morphing.Relative );
		}
	} );
}

/** An attribute's values as floats (quantized and interleaved ones too). */
function Floats( attribute: Attribute ): Float32Array {
	const out = new Float32Array( attribute.count * attribute.itemSize );

	for ( let i = 0; i < attribute.count; i++ ) {
		for ( let k = 0; k < attribute.itemSize; k++ ) {
			out[i * attribute.itemSize + k] = attribute.getComponent( i, k );
		}
	}
	return out;
}

/** A mesh's morph targets, taken off a geometry of its own (null: none). */
function Take( mesh: Mesh ): Morphing | null {
	const targets = mesh.geometry.morphAttributes;
	const names = ( [ "position", "normal" ] as const ).filter(
		( name ) => targets[name] && mesh.geometry.getAttribute( name ),
	);
	let morphing: Morphing | null = null;

	if ( names.length > 0 ) {
		const geometry = mesh.geometry.clone();

		morphing = {
			Parts: names.map( ( name ) => {
				const base = Floats( geometry.getAttribute( name ) );
				const out = new BufferAttribute(
					Float32Array.from( base ),
					geometry.getAttribute( name ).itemSize,
				);

				geometry.setAttribute( name, out );
				return {
					Base: base,
					Targets: targets[name]!.map( Floats ),
					Out: out,
				};
			} ),
			Relative: geometry.morphTargetsRelative,
			Weights: [],
		};
		geometry.morphAttributes = {};
		mesh.geometry = geometry;
	}
	Morphings.set( mesh, morphing );
	return morphing;
}

function Same( a: readonly number[], b: readonly number[] ): boolean {
	return a.length === b.length && a.every( ( v, i ) => v === b[i] );
}

/**
 * base + sum of weight * target (a target a difference from the base, or not).
 */
function Blend(
	part: Blended,
	weights: readonly number[],
	relative: boolean,
): void {
	const out = part.Out.array as Float32Array;
	const sum = weights.reduce( ( a, w ) => a + w, 0 );
	const keep = relative ? 1 : 1 - sum;

	for ( let i = 0; i < out.length; i++ ) {
		out[i] = part.Base[i]! * keep;
	}
	part.Targets.forEach( ( target, t ) => {
		// (a weight a target: three.js keeps them so)
		const weight = weights[t]!;

		for ( let i = 0; weight !== 0 && i < out.length; i++ ) {
			out[i] = out[i]! + weight * target[i]!;
		}
	} );
	part.Out.needsUpdate = true;
}
