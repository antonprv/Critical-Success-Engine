import { Color, PerspectiveCamera, RenderTarget, Vector3 } from "three/webgpu";
import type { Scene } from "three/webgpu";

const Directions = [
	[1, 0, 0], [-1, 0, 0], [0, 1, 0],
	[0, -1, 0], [0, 0, 1], [0, 0, -1],
] as const;

export interface ProbeFaceRenderer {
	autoClear: boolean;
	getRenderTarget(): RenderTarget | null;
	getActiveCubeFace(): number;
	getActiveMipmapLevel(): number;
	getClearColor( target: Color ): Color;
	getClearAlpha(): number;
	setClearColor( color: Color, alpha: number ): void;
	setRenderTarget( target: RenderTarget | null, face?: number, mip?: number ): void;
	render( scene: Scene, camera: PerspectiveCamera ): void;
	readRenderTargetPixelsAsync(
		target: RenderTarget, x: number, y: number, width: number, height: number,
	): Promise<ArrayBufferView>;
}

/** Rasterizes one caller-prepared data pass and returns RGBA8 in probe cube order. */
export async function CaptureProbeFace(
	renderer: ProbeFaceRenderer, scene: Scene, position: Vector3,
	face: 0 | 1 | 2 | 3 | 4 | 5, size: number, near: number, far: number,
	bottomUp: boolean, signal?: AbortSignal,
): Promise<Uint8Array> {
	signal?.throwIfAborted();
	if ( !Number.isInteger( size ) || size < 1 || !Number.isFinite( far )
		|| !Number.isFinite( near ) || near <= 0 || near >= far ) {
		throw new RangeError( "Invalid probe capture size or clip range" );
	}

	const camera = new PerspectiveCamera( 90, 1, near, far );
	camera.position.copy( position );
	if ( face === 2 || face === 3 ) {
		camera.up.set( 0, 0, face === 2 ? -1 : 1 );
	}
	camera.lookAt( new Vector3( ...Directions[face] ).add( position ) );

	const previous = renderer.getRenderTarget();
	const previousFace = renderer.getActiveCubeFace();
	const previousMip = renderer.getActiveMipmapLevel();
	const previousColor = renderer.getClearColor( new Color() );
	const previousAlpha = renderer.getClearAlpha();
	const previousAutoClear = renderer.autoClear;
	const target = new RenderTarget( size, size );

	try {
		let pending: Promise<ArrayBufferView>;

		try {
			renderer.setRenderTarget( target );
			renderer.setClearColor( new Color( 0 ), 0 );
			renderer.autoClear = true;
			renderer.render( scene, camera );
			pending = renderer.readRenderTargetPixelsAsync( target, 0, 0, size, size );
		} finally {
			renderer.autoClear = previousAutoClear;
			renderer.setClearColor( previousColor, previousAlpha );
			renderer.setRenderTarget( previous, previousFace, previousMip );
		}
		const pixels = await pending;
		signal?.throwIfAborted();
		if ( !( pixels instanceof Uint8Array ) || pixels.byteLength !== size * size * 4 ) {
			throw new Error( "Expected tightly packed RGBA8 probe readback" );
		}
		const result = new Uint8Array( pixels.length );

		for ( let row = 0; row < size; row++ ) {
			const sourceRow = bottomUp ? size - row - 1 : row;

			for ( let column = 0; column < size; column++ ) {
				// The camera's right vector points opposite the probe cube's U axis.
				const source = ( sourceRow * size + size - column - 1 ) * 4;
				result.set( pixels.subarray( source, source + 4 ), ( row * size + column ) * 4 );
			}
		}
		return result;
	} finally {
		target.dispose();
	}
}
