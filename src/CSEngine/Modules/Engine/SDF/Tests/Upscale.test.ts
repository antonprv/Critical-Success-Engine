// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import type {
	RenderTargetTexture,
} from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { describe, expect, it, vi } from "vitest";
import { FrameSize, FsrUpscaler } from "../Source/Render/Index";
import { NewScene } from "./RenderScene";

/** What the upscaler keeps to itself, for the checks. */
interface Inside {
	_upscaled: RenderTargetTexture;
	_easu: EffectWrapper;
	_rcas: EffectWrapper;
	_renderer: { render: ( wrapper: EffectWrapper, target: unknown ) => void; };
}

function Scene() {
	const scene = NewScene();
	const engine = scene.getEngine();

	vi.spyOn( engine, "getRenderWidth" ).mockReturnValue( 800 );
	vi.spyOn( engine, "getRenderHeight" ).mockReturnValue( 600 );
	return { scene, engine };
}

describe( "FrameSize", () => {
	it( "is the camera's output target's, else the canvas's", () => {
		const { scene } = Scene();

		expect( FrameSize( scene ) ).toEqual( { width: 800, height: 600 } );
		const camera = new FreeCamera( "eye", Vector3.Zero(), scene );

		expect( FrameSize( scene ) ).toEqual( { width: 800, height: 600 } );
		const fsr = new FsrUpscaler( scene, { Scale: 0.5 } );

		scene.render();
		expect( camera.outputRenderTarget ).toBe( fsr.Input );
		expect( FrameSize( scene ) ).toEqual( { width: 400, height: 300 } );
		fsr.Dispose();
	} );
} );

describe( "FsrUpscaler", () => {
	it(
		"draws the frame at a scale of the screen, then up to it and sharpened",
		() => {
			const { scene } = Scene();
			const fsr = new FsrUpscaler( scene );
			const inside = fsr as unknown as Inside;

			expect( [ fsr.Scale, fsr.Sharpness ] ).toEqual( [ 0.5, 0.25 ] );
			// no camera: nothing drawn into it, nothing presented
			const render = vi.spyOn( inside._renderer, "render" );

			// (a scene without a camera can't render: its frame's two moments)
			scene.onBeforeRenderObservable.notifyObservers( scene );
			scene.onAfterRenderObservable.notifyObservers( scene );
			expect( render ).not.toHaveBeenCalled();

			const camera = new FreeCamera( "eye", Vector3.Zero(), scene );

			vi.spyOn( inside._easu, "isReady" ).mockReturnValue( true );
			const rcasReady = vi.spyOn( inside._rcas, "isReady" )
				.mockReturnValue( false );

			// shaders not compiled yet: the frame is not presented
			scene.render();
			expect( camera.outputRenderTarget ).toBe( fsr.Input );
			expect( fsr.Input.getSize() )
				.toEqual( { width: 400, height: 300 } );
			expect( inside._upscaled.getSize() )
				.toEqual( { width: 800, height: 600 } );
			expect( render ).not.toHaveBeenCalled();

			// EASU into the upscaled target, RCAS from it to the screen
			rcasReady.mockReturnValue( true );
			render.mockImplementation( ( wrapper ) => {
				wrapper.onApplyObservable.notifyObservers( {} );
			} );
			const easu = vi.spyOn( inside._easu.effect, "setFloat4" )
				.mockImplementation( () => inside._easu.effect );
			const sharpness = vi.spyOn( inside._rcas.effect, "setFloat" )
				.mockImplementation( () => inside._rcas.effect );

			scene.render();
			expect( render.mock.calls.map( ( [ wrapper, target ] ) => [
				wrapper,
				target,
			] ) ).toEqual( [
				[ inside._easu, inside._upscaled.renderTarget ],
				[ inside._rcas, null ],
			] );
			expect( easu )
				.toHaveBeenCalledWith( "easuScale", 0.5, 0.5, -0.25, -0.25 );
			expect( sharpness )
				.toHaveBeenCalledWith( "rcasSharpness", Math.pow( 2, -0.25 ) );

			// no sharpening: EASU straight to the screen; a scale kept in
			// 0.25..1; the same size twice: no resize
			fsr.Sharpness = -1;
			fsr.Scale = 0.1;
			render.mockClear();
			scene.render();
			expect( render.mock.calls.map( ( [ , target ] ) => target ) )
				.toEqual( [ null ] );
			expect( fsr.Input.getSize() )
				.toEqual( { width: 200, height: 150 } );
			const resize = vi.spyOn( fsr.Input, "resize" );

			scene.render();
			expect( resize ).not.toHaveBeenCalled();

			// another camera: the first one gets its screen back
			const other = new FreeCamera( "other", Vector3.Zero(), scene );

			scene.activeCamera = other;
			scene.render();
			expect( camera.outputRenderTarget ).toBeNull();
			expect( other.outputRenderTarget ).toBe( fsr.Input );

			// a camera that draws elsewhere already is left alone on dispose
			other.outputRenderTarget = null;
			fsr.Dispose();
			expect( other.outputRenderTarget ).toBeNull();
		},
	);

	it( "gives the camera its screen back when disposed", () => {
		const { scene } = Scene();
		const camera = new FreeCamera( "eye", Vector3.Zero(), scene );
		const fsr = new FsrUpscaler( scene, { Scale: 0.75, Sharpness: 0 } );

		scene.render();
		expect( camera.outputRenderTarget ).toBe( fsr.Input );
		fsr.Dispose();
		expect( camera.outputRenderTarget ).toBeNull();
		// the screen too small to measure: one pixel at least
		const tiny = new FsrUpscaler( scene );

		vi.mocked( scene.getEngine().getRenderWidth ).mockReturnValue( 0 );
		vi.mocked( scene.getEngine().getRenderHeight ).mockReturnValue( 0 );
		scene.render();
		expect( tiny.Input.getSize() ).toEqual( { width: 1, height: 1 } );
		tiny.Dispose();
	} );
} );
