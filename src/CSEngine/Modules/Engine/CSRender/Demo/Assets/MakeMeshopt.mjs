// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Makes knot-meshopt.glb: a torus knot (three.js's geometry) as glTF with its
// buffers compressed by meshoptimizer (EXT_meshopt_compression) - our own
// test model for the meshopt decoder. Run again only if this changes:
//
//   node Demo/Assets/MakeMeshopt.mjs

import { writeFileSync } from "node:fs";
import { MeshoptEncoder } from "meshoptimizer";
import { TorusKnotGeometry } from "../../Vendor/three/src/Three.Core.js";

const geometry = new TorusKnotGeometry( 0.6, 0.2, 128, 16 );
const position = geometry.getAttribute( "position" );
const normal = geometry.getAttribute( "normal" );
const index = new Uint16Array( geometry.getIndex().array );
const count = position.count;

await MeshoptEncoder.ready;

/** A buffer's bytes, padded to 4 as glTF wants. */
const Bytes = ( array ) => new Uint8Array( array.buffer, array.byteOffset, array.byteLength );
const Pad = ( length ) => ( length + 3 ) & ~3;
const parts = [
	{ raw: Bytes( new Float32Array( position.array ) ), stride: 12, mode: "ATTRIBUTES", count },
	{ raw: Bytes( new Float32Array( normal.array ) ), stride: 12, mode: "ATTRIBUTES", count },
	{ raw: Bytes( index ), stride: 2, mode: "TRIANGLES", count: index.length },
].map( ( part ) => ( {
	...part,
	packed: part.mode === "TRIANGLES"
		? MeshoptEncoder.encodeIndexBuffer( part.raw, part.count, part.stride )
		: MeshoptEncoder.encodeVertexBuffer( part.raw, part.count, part.stride ),
} ) );
let packedAt = 0;
let rawAt = 0;
const bufferViews = parts.map( ( part ) => {
	const view = {
		buffer: 1,
		byteOffset: rawAt,
		byteLength: part.raw.byteLength,
		...( part.mode === "ATTRIBUTES" ? { byteStride: part.stride } : {} ),
		extensions: {
			EXT_meshopt_compression: {
				buffer: 0,
				byteOffset: packedAt,
				byteLength: part.packed.byteLength,
				byteStride: part.stride,
				count: part.count,
				mode: part.mode,
			},
		},
	};

	packedAt += Pad( part.packed.byteLength );
	rawAt += Pad( part.raw.byteLength );
	return view;
} );
const bounds = geometry.computeBoundingBox() ?? geometry.boundingBox;
const json = {
	asset: { version: "2.0", generator: "CSRender Demo/Assets/MakeMeshopt.mjs", copyright: "Critical Success Engine" },
	extensionsUsed: [ "EXT_meshopt_compression" ],
	extensionsRequired: [ "EXT_meshopt_compression" ],
	scene: 0,
	scenes: [ { nodes: [ 0 ] } ],
	nodes: [ { mesh: 0, name: "Knot" } ],
	meshes: [ { primitives: [ { attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 } ] } ],
	materials: [ { pbrMetallicRoughness: { baseColorFactor: [ 0.2, 0.75, 0.4, 1 ], metallicFactor: 0, roughnessFactor: 0.4 } } ],
	accessors: [
		{ bufferView: 0, componentType: 5126, count, type: "VEC3", min: bounds.min.toArray(), max: bounds.max.toArray() },
		{ bufferView: 1, componentType: 5126, count, type: "VEC3" },
		{ bufferView: 2, componentType: 5123, count: index.length, type: "SCALAR" },
	],
	bufferViews,
	buffers: [
		{ byteLength: packedAt },
		{ byteLength: rawAt, extensions: { EXT_meshopt_compression: { fallback: true } } },
	],
};
const bin = new Uint8Array( packedAt );

parts.reduce( ( at, part ) => {
	bin.set( part.packed, at );
	return at + Pad( part.packed.byteLength );
}, 0 );
const text = new TextEncoder().encode( JSON.stringify( json ) );
const jsonChunk = new Uint8Array( Pad( text.length ) ).fill( 0x20 );

jsonChunk.set( text );
const total = 12 + 8 + jsonChunk.length + 8 + bin.length;
const glb = new DataView( new ArrayBuffer( total ) );

glb.setUint32( 0, 0x46546C67, true );
glb.setUint32( 4, 2, true );
glb.setUint32( 8, total, true );
glb.setUint32( 12, jsonChunk.length, true );
glb.setUint32( 16, 0x4E4F534A, true );
new Uint8Array( glb.buffer ).set( jsonChunk, 20 );
glb.setUint32( 20 + jsonChunk.length, bin.length, true );
glb.setUint32( 24 + jsonChunk.length, 0x004E4942, true );
new Uint8Array( glb.buffer ).set( bin, 28 + jsonChunk.length );
writeFileSync( new URL( "knot-meshopt.glb", import.meta.url ), new Uint8Array( glb.buffer ) );
console.log( `knot-meshopt.glb: ${ total } bytes (${ rawAt } uncompressed)` );
