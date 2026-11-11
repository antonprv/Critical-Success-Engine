// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CsRenderer, CsScene } from "@cse/render";
import { CreateAabb, EditList, GroundPlane, SdfBakedLayer, SdfField,
	SdfWorld, SplatEdit } from "@cse/sdf";
import { CsSdfMeshLayer } from "@cse/sdf/csr";
import { BatchedMesh, Scene, PerspectiveCamera } from "three/webgpu";
import { VolumeUploads } from "./VolumeUploads.mjs";

// Diagnostic interception is confined to this standalone workload page.
// Counters describe API work, not physical bus traffic or resident VRAM.
let counters = {};
let queue;
let drawListBuilds = 0;
Wrap( BatchedMesh.prototype, "_updateDrawParameters", () => drawListBuilds++ );
const bufferSizes = new WeakMap();
const textureSizes = new WeakMap();
const textureFormats = new WeakMap();
const bundleCommands = new WeakMap();
const recordedBundles = new WeakMap();
let liveBufferBytes = 0;
let liveTextureBytes = 0;
const Increment = ( name, amount = 1 ) => {
	counters[name] = ( counters[name] ?? 0 ) + amount;
};
function Wrap( prototype, name, observe ) {
	const original = prototype[name];

	prototype[name] = function ( ...args ) {
		const result = original.apply( this, args );

		observe( this, args, result );
		return result;
	};
}
function Extent( size ) {
	return Array.isArray( size )
		? [ size[0], size[1] ?? 1, size[2] ?? 1 ]
		: [ size.width, size.height ?? 1, size.depthOrArrayLayers ?? 1 ];
}
// The cases below use uncompressed rgba8 and the renderer's depth targets.
// Unsupported formats remain explicitly unaccounted, never silently zero.
function TextureBytes( descriptor ) {
	const bytes = { rgba8unorm: 4, "rgba8unorm-srgb": 4, bgra8unorm: 4,
		"bgra8unorm-srgb": 4, depth24plus: 4, depth32float: 4,
		rgba16float: 8, r32float: 4, rgba32float: 16, rg32float: 8,
		r8unorm: 1, r8uint: 1, r16float: 2 }[descriptor.format];

	if ( !bytes ) {
		Increment( "unaccountedTextureAllocations" );
		return 0;
	}
	let [ width, height, depth ] = Extent( descriptor.size );
	let total = 0;

	for ( let mip = 0; mip < ( descriptor.mipLevelCount ?? 1 ); mip++ ) {
		total += width * height * depth * bytes
			* ( descriptor.sampleCount ?? 1 );
		width = Math.max( 1, width >> 1 );
		height = Math.max( 1, height >> 1 );
		if ( descriptor.dimension === "3d" ) {
			depth = Math.max( 1, depth >> 1 );
		}
	}
	return total;
}
Wrap( GPUDevice.prototype, "createBuffer", ( device, [ descriptor ], buffer ) => {
	queue = device.queue;
	bufferSizes.set( buffer, descriptor.size );
	liveBufferBytes += descriptor.size;
	counters.peakLiveBufferBytes = Math.max( counters.peakLiveBufferBytes ?? 0, liveBufferBytes );
	Increment( "bufferAllocations" );
	Increment( "bufferAllocatedBytes", descriptor.size );
	if ( descriptor.mappedAtCreation ) Increment( "bufferMappedAtCreationBytes", descriptor.size );
} );
Wrap( GPUBuffer.prototype, "destroy", ( buffer ) => {
	liveBufferBytes -= bufferSizes.get( buffer ) ?? 0;
	bufferSizes.delete( buffer );
} );
Wrap( GPUDevice.prototype, "createTexture", ( _, [ descriptor ], texture ) => {
	const bytes = TextureBytes( descriptor );

	textureSizes.set( texture, bytes );
	textureFormats.set( texture, descriptor.format );
	liveTextureBytes += bytes;
	counters.peakEstimatedTextureBytes = Math.max( counters.peakEstimatedTextureBytes ?? 0, liveTextureBytes );
	Increment( "textureAllocations" );
	Increment( "textureAllocatedBytes", bytes );
} );
Wrap( GPUTexture.prototype, "destroy", ( texture ) => {
	liveTextureBytes -= textureSizes.get( texture ) ?? 0;
	textureSizes.delete( texture );
} );
Wrap( GPUQueue.prototype, "writeBuffer", ( _, args ) => {
	const data = args[2];
	const element = data.BYTES_PER_ELEMENT ?? 1;
	const bytes = args[4] === undefined
		? data.byteLength - ( args[3] ?? 0 ) * element : args[4] * element;

	Increment( "bufferWrites" );
	Increment( "bufferWrittenBytes", bytes );
} );
Wrap( GPUQueue.prototype, "writeTexture", ( _, args ) => {
	Increment( "textureWrites" );
	const bytes = { r8unorm: 1, rgba8unorm: 4 }[textureFormats.get( args[0].texture )];

	if ( bytes ) {
		Increment( "textureLogicalWrittenBytes", Extent( args[3] ).reduce( ( total, size ) => total * size, bytes ) );
	} else Increment( "unaccountedTextureWrites" );
	// Source span includes row padding; it is not a measured PCIe transfer.
	Increment( "textureSourceBytes", args[1].byteLength );
} );
Wrap( GPUQueue.prototype, "submit", ( _, [ commands ] ) => {
	Increment( "queueSubmissions" );
	Increment( "commandBuffers", commands.length );
} );
for ( const name of [ "createBindGroup", "createRenderPipeline",
	"createRenderPipelineAsync", "createRenderBundleEncoder" ] ) {
	Wrap( GPUDevice.prototype, name, () => Increment( name ) );
}
for ( const name of [ "draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect" ] ) {
	const Stats = ( args ) => ( {
		draws: 1,
		triangles: name.endsWith( "Indirect" ) ? 0 : args[0] / 3 * ( args[1] ?? 1 ),
		indirect: name.endsWith( "Indirect" ) ? 1 : 0,
	} );

	Wrap( GPURenderPassEncoder.prototype, name, ( _, args ) => {
		const stats = Stats( args );

		Increment( "executedDrawCalls", stats.draws );
		Increment( "executedTriangleEstimate", stats.triangles );
		Increment( "indirectDrawCalls", stats.indirect );
	} );
	Wrap( GPURenderBundleEncoder.prototype, name, ( encoder, args ) => {
		const stats = bundleCommands.get( encoder ) ?? { draws: 0, triangles: 0, indirect: 0 };
		const added = Stats( args );

		for ( const key of Object.keys( stats ) ) stats[key] += added[key];
		bundleCommands.set( encoder, stats );
	} );
}
Wrap( GPURenderBundleEncoder.prototype, "finish", ( encoder, _, bundle ) => {
	recordedBundles.set( bundle, bundleCommands.get( encoder ) ?? { draws: 0, triangles: 0, indirect: 0 } );
	bundleCommands.delete( encoder );
} );
Wrap( GPURenderPassEncoder.prototype, "executeBundles", ( _, [ bundles ] ) => {
	Increment( "executeBundles" );
	for ( const bundle of bundles ) {
		const stats = recordedBundles.get( bundle );

		if ( !stats ) throw new Error( "Unobserved GPU render bundle" );
		Increment( "executedDrawCalls", stats.draws );
		Increment( "executedTriangleEstimate", stats.triangles );
		Increment( "indirectDrawCalls", stats.indirect );
	}
} );

const canvas = document.querySelector( "canvas" );
const renderer = await CsRenderer.Create( canvas, { Backend: "webgpu", Fxaa: false } );
if ( renderer.Backend !== "WebGPU" || /swiftshader|software/iu.test( renderer.Gpu ) ) {
	throw new Error( `Hardware WebGPU required: ${ renderer.Backend }, ${ renderer.Gpu }` );
}
renderer.Resize( 1280, 720, 1 );
const gpuTimingSupported = renderer.MeasureGpu( true );
const scene = new CsScene( {
	Compile: ( mesh ) => renderer.Compile( mesh, scene ),
} );
scene.SetAspect( 1280 / 720 );
scene.Camera.position.set( 0, 75, 95 );
scene.Camera.lookAt( 0, 0, 0 );

async function Frame() {
	renderer.Render( scene );
	// Keep queue depth bounded. This diagnostic is not an FPS benchmark.
	await queue?.onSubmittedWorkDone();
}

async function NativeWorkload( kind, args = [] ) {
	// The engine hosts physics in a worker too. A native failure cannot
	// contaminate another case's runtime or the diagnostic renderer.
	const worker = new Worker( new URL( "./PhysicsWorker.mjs", import.meta.url ), { type: "module" } );
	let timeout;

	try {
		return await new Promise( ( resolve, reject ) => {
			timeout = setTimeout( () => reject( new Error( "Physics worker timeout" ) ), 120000 );
			worker.onmessage = ( { data } ) => {
				if ( data.phase ) {
					console.log( `[workload] ${ data.phase }` );
					return;
				}
				if ( data.error ) {
					reject( new Error( data.error ) );
				} else {
					resolve( data.result );
				}
			};
			worker.onerror = event => reject( new Error( event.message ) );
			worker.postMessage( { kind, args } );
		} );
	} finally {
		clearTimeout( timeout );
		worker.terminate();
	}
}

window.workload = {
	VolumeUploads: () => VolumeUploads( renderer, () => { counters = {}; }, () => ( { ...counters } ) ),
	Bodies: ( ...args ) => NativeWorkload( "bodies", args ),
	Colliders: () => NativeWorkload( "colliders" ),
	MeshSweeps: () => NativeWorkload( "mesh-sweeps" ),
	DrawLists( count, moving ) {
		const root = new Scene();
		const layer = new CsSdfMeshLayer( root, null );
		const chunks = Array.from( { length: count }, ( _, i ) => {
			const x = i % 64 - 32;
			const z = Math.floor( i / 64 );

			return { Key: String( i ), Coord: [ i, 0, 0 ], Level: 0, Version: 1,
				Mesh: { Positions: new Float32Array( [ x, 0, z, x + 0.8, 0, z, x, 0, z + 0.8 ] ),
					Normals: new Float32Array( [ 0, 1, 0, 0, 1, 0, 0, 1, 0 ] ),
					Ao: new Float32Array( [ 1, 1, 1 ] ),
					MaterialIds: new Uint16Array( 3 ),
					MaterialIdsB: new Uint16Array( 3 ),
					MaterialMix: new Uint8Array( 3 ),
					Indices: new Uint16Array( [ 0, 1, 2 ] ) } };
		} );

		layer.Apply( { Built: chunks, Removed: [], Remaining: 0 } );
		root.updateMatrixWorld( true );
		const batches = root.children;
		const cameras = Array.from( { length: 5 }, () => new PerspectiveCamera( 70, 16 / 9, 0.1, 1000 ) );
		const cachedMethods = batches.map( batch => batch._updateDrawParameters );
		const Run = ( cached ) => {
			drawListBuilds = 0;
			const plans = [];

			for ( let frame = 0; frame < 60; frame++ ) {
				for ( let view = 0; view < cameras.length; view++ ) {
					const camera = cameras[view];

					camera.position.set( view * 3 + ( moving ? Math.sin( frame / 10 ) * 5 : 0 ), 60, 100 );
					camera.lookAt( 0, 0, 20 );
					camera.updateMatrixWorld( true );
					for ( let i = 0; i < batches.length; i++ ) {
						const batch = batches[i];

						( cached ? cachedMethods[i] : BatchedMesh.prototype._updateDrawParameters )
							.call( batch, camera, batch.geometry, batch.material );
						plans.push( [ batch._multiDrawCount,
							Array.from( batch._multiDrawStarts.slice( 0, batch._multiDrawCount ) ),
							Array.from( batch._multiDrawCounts.slice( 0, batch._multiDrawCount ) ),
							Array.from( batch._indirectTexture.image.data.slice( 0, batch._multiDrawCount ) ) ] );
					}
				}
			}
			return { builds: drawListBuilds, plans: JSON.stringify( plans ) };
		};
		const baseline = Run( false );
		const candidate = Run( true );
		const same = baseline.plans === candidate.plans;
		const cacheBytes = batches.reduce( ( total, batch ) => total
			+ batch._views.reduce( ( bytes, view ) => bytes + view.Matrices.byteLength
				+ view.Starts.byteLength + view.Counts.byteLength + view.Ids.byteLength, 0 ), 0 );

		layer.Dispose();
		if ( !same ) throw new Error( "Draw-list oracle mismatch" );
		return { count, moving, frames: 60, views: 5, same,
			baselineBuilds: baseline.builds, cachedBuilds: candidate.builds, cacheBytes };
	},
	async PermanentSplats( count, spread ) {
		const initial = SdfBakedLayer.Bake(
			new SdfField( new EditList(), new GroundPlane( 0 ) ),
			{ Bounds: CreateAabb( -8, -2, -8, 8, 2, 8 ), Spacing: 0.5 },
		).Serialize();
		const world = SdfWorld.FromBase( initial, { MaxEdits: 32 } );
		const replica = SdfWorld.FromBase( initial, { MaxEdits: 32 } );
		let deltaBytes = 0;
		let messages = 0;
		let maxRecentEdits = 0;
		const start = performance.now();

		for ( let i = 0; i < count; i++ ) {
			world.Add( SplatEdit( {
				Position: spread
					? [ ( i % 31 - 15 ) * 0.45, 0, ( Math.floor( i / 31 ) % 31 - 15 ) * 0.45 ]
					: [ Math.sin( i * 0.7 ) * 0.3, 0, Math.cos( i * 0.7 ) * 0.3 ],
				Normal: [ 0, 1, 0 ], Radius: 0.2,
				Carve: i % 2 === 0, MaterialId: i % 7,
			} ) );
			maxRecentEdits = Math.max( maxRecentEdits, world.Edits.Count );
			if ( i % 128 === 127 || i === count - 1 ) {
				const delta = world.Edits.TakeDelta();

				deltaBytes += delta.byteLength;
				messages++;
				replica.Edits.ApplyDelta( delta );
			}
		}
		const durationMs = performance.now() - start;
		const Digest = async ( buffer ) => Array.from(
			new Uint8Array( await crypto.subtle.digest( "SHA-256", buffer ) ),
			byte => byte.toString( 16 ).padStart( 2, "0" ),
		).join( "" );
		const base = world.Base.Serialize();
		const recent = world.Edits.Serialize();
		const baseHash = await Digest( base );
		const replicaHash = await Digest( replica.Base.Serialize() );
		const editHash = await Digest( recent );
		const replicaEditHash = await Digest( replica.Edits.Serialize() );

		if ( baseHash !== replicaHash || editHash !== replicaEditHash
			|| maxRecentEdits > 32 ) throw new Error( "SDF replay mismatch" );
		return { count, spread, durationMs, deltaBytes, messages, maxRecentEdits,
			spacing: 0.5, radius: 0.2,
			baseBytes: base.byteLength, recentBytes: recent.byteLength,
			baseHash, editHash, replicaHash, replicaEditHash,
			scope: "baked SDF folding and replica replay; excludes remeshing, physics and GPU" };
	},
	async Instances( count, groups = 1, moving = false, visible = true ) {
		scene.Camera.position.set( 0, 75, 95 );
		scene.Camera.lookAt( 0, 0, 0 );
		scene.Clear();
		await Frame();
		counters = {};
		const empty = { bufferBytes: liveBufferBytes,
			textureBytes: liveTextureBytes, resources: { ...renderer.Resources } };
		const width = Math.ceil( Math.sqrt( count ) );

		for ( let group = 0; group < groups; group++ ) {
			const poses = [];

			for ( let i = group; i < count; i += groups ) {
				poses.push( [ ( i % width - width / 2 ) * 100 / width
					+ ( visible ? 0 : 10000 ), 0,
					( Math.floor( i / width ) - width / 2 ) * 100 / width,
				0, 0, 0, 1 ] );
			}
			scene.SpawnInstances( group + 1,
				{ Kind: "Box", Size: [ 0.15, 0.15, 0.15 ] }, poses,
				[ 0.2 + group % 5 * 0.15, 0.6, 0.85 ], "Basic" );
		}
		await scene.Compiled;
		await renderer.Compile( scene.Scene, scene );
		const expectedDraws = visible ? groups + 1 : 1;
		let stableFrames = 0;
		let warmupFrames = 0;

		while ( stableFrames < 3 && warmupFrames++ < 120 ) {
			const before = counters.executedDrawCalls ?? 0;

			await Frame();
			stableFrames = ( counters.executedDrawCalls ?? 0 ) - before === expectedDraws
				? stableFrames + 1 : 0;
			await new Promise( requestAnimationFrame );
		}
		if ( stableFrames < 3 ) throw new Error( "Scene did not finish compiling" );
		const load = { ...counters };
		const loaded = { bufferBytes: liveBufferBytes,
			textureBytes: liveTextureBytes, resources: { ...renderer.Resources } };

		counters = {};
		const frames = 30;
		const firstFrame = renderer.Frame + 1;
		const draws = [];
		const triangles = [];
		const times = [];

		for ( let i = 0; i < frames; i++ ) {
			if ( moving ) {
				scene.Camera.position.x = Math.sin( i / 10 ) * 20;
				scene.Camera.lookAt( 0, 0, 0 );
			}
			const from = performance.now();

			const beforeDraws = counters.executedDrawCalls ?? 0;
			const beforeTriangles = counters.executedTriangleEstimate ?? 0;

			await Frame();
			times.push( performance.now() - from );
			draws.push( ( counters.executedDrawCalls ?? 0 ) - beforeDraws );
			triangles.push( ( counters.executedTriangleEstimate ?? 0 ) - beforeTriangles );
		}
		const steady = { ...counters };
		const lastFrame = renderer.Frame;
		const gpuFrames = ( await renderer.GpuFrames() ).filter(
			( [ frame ] ) => frame >= firstFrame && frame <= lastFrame,
		);
		const screenshot = canvas.toDataURL( "image/png" );

		if ( draws.some( calls => calls !== expectedDraws ) ) {
			throw new Error( "Incomplete workload frame" );
		}

		scene.Clear();
		for ( let i = 0; i < 4; i++ ) {
			await Frame();
		}
		const released = { bufferBytes: liveBufferBytes,
			textureBytes: liveTextureBytes, resources: { ...renderer.Resources } };

		if ( released.bufferBytes !== empty.bufferBytes
			|| released.textureBytes !== empty.textureBytes ) {
			throw new Error( "Scene resources did not return to the empty baseline" );
		}

		return { count, groups, moving, visible, frames, warmupFrames, empty, load, loaded,
			steady, released, draws, triangles, times, gpuFrames,
			backend: renderer.Backend, gpu: renderer.Gpu, gpuTimingSupported, screenshot };
	},
};
document.title = "Workload ready";
