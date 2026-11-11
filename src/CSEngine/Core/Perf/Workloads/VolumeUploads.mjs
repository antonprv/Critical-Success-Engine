// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SdfNodes } from "../../../Modules/Engine/SDF/Source/Csr/SdfTsl.ts";

export async function VolumeUploads( renderer, reset, counts ) {
	const n = 96;
	const backend = renderer.Three.backend;
	const device = backend.device;
	const Digest = async data => Array.from(
		new Uint8Array( await crypto.subtle.digest( "SHA-256", data ) ),
		byte => byte.toString( 16 ).padStart( 2, "0" ),
	).join( "" );
	const Read = async texture => {
		const channels = texture.image.data.length / ( n * n * n );
		const stride = Math.ceil( n * channels / 256 ) * 256;
		const buffer = device.createBuffer( { size: stride * n * n,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ } );

		try {
			const encoder = device.createCommandEncoder();

			encoder.copyTextureToBuffer( { texture: backend.get( texture ).texture },
				{ buffer, bytesPerRow: stride, rowsPerImage: n }, [ n, n, n ] );
			device.queue.submit( [ encoder.finish() ] );
			await buffer.mapAsync( GPUMapMode.READ );
			const source = new Uint8Array( buffer.getMappedRange() );
			const packed = new Uint8Array( n * n * n * channels );

			for ( let row = 0; row < n * n; row++ ) {
				packed.set( source.subarray( row * stride, row * stride + n * channels ), row * n * channels );
			}
			const cpu = texture.image.data;

			if ( packed.some( ( byte, i ) => byte !== cpu[i] ) ) throw new Error( "GPU volume readback mismatch" );
			return await Digest( packed );
		} finally {
			buffer.unmap();
			buffer.destroy();
		}
	};
	const Run = async compact => {
		const nodes = new SdfNodes();
		const volume = { Data: new Uint8Array( n * n * n * 4 ),
			Resolution: [ n, n, n ], Min: [ 0, 0, 0 ], Spacing: 0.1, Range: 1 };
		const Upload = () => {
			renderer.Three.initTexture( nodes.Distance );
			renderer.Three.initTexture( nodes.Materials );
		};

		nodes.SetVolume( volume );
		Upload();
		await device.queue.onSubmittedWorkDone();
		reset();
		const start = performance.now();

		for ( let edit = 0; edit < 1000; edit++ ) {
			const x = edit * 17 % 91;
			const y = edit * 23 % 90;
			const z = edit * 31 % 89;
			const part = new Uint8Array( 5 * 6 * 7 * 4 );
			let at = 0;

			for ( let k = z; k < z + 7; k++ ) for ( let j = y; j < y + 6; j++ ) for ( let i = x; i < x + 5; i++ ) {
				const index = ( i + j * n + k * n * n ) * 4;

				for ( let channel = 0; channel < 4; channel++ ) {
					const byte = ( edit + channel * 11 ) % 256;

					volume.Data[index + channel] = byte;
					part[at++] = byte;
				}
			}
			if ( compact ) {
				nodes.SetVolume( { ...volume, Data: part, Region: [ x, y, z, 5, 6, 7 ] } );
				Upload();
			} else {
				// Explicit uncoalesced full-slice control, not an old build.
				for ( let k = z; k < z + 7; k++ ) {
					nodes.SetVolume( { ...volume, First: k,
						Data: volume.Data.subarray( k * n * n * 4, ( k + 1 ) * n * n * 4 ) } );
					Upload();
				}
			}
		}
		await device.queue.onSubmittedWorkDone();
		const work = counts();
		const durationMs = performance.now() - start;

		try {
			return { compact, work, durationMs,
				distanceHash: await Read( nodes.Distance ),
				materialHash: await Read( nodes.Materials ) };
		} finally {
			nodes.Dispose();
		}
	};
	const control = await Run( false );
	const compact = await Run( true );
	const same = control.distanceHash === compact.distanceHash
		&& control.materialHash === compact.materialHash;

	if ( !same ) throw new Error( "Volume upload oracle mismatch" );
	return { control, compact, same, edits: 1000, resolution: n,
		scope: "identical fixed texture edits; uncoalesced slice control versus compact boxes, GPU readback verified" };
}
