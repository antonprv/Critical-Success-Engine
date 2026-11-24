import { Color, RenderTarget, Scene, Vector3 } from "three/webgpu";
import { expect, it, vi } from "vitest";
import {
	CaptureProbeFace, type ProbeFaceRenderer,
} from "../Source/CaptureProbeFace.ts";

it(
	"normalizes raster orientation and restores the active target before "
		+ "readback resolves",
	async () => {
		const previous = new RenderTarget( 1, 1 );
		const color = new Color( 0xff0000 );
		const pixels = Uint8Array.of(
			1,
			0,
			0,
			0,
			2,
			0,
			0,
			0,
			3,
			0,
			0,
			0,
			4,
			0,
			0,
			0,
		);
		let release!: ( value: Uint8Array ) => void;
		const readback = new Promise<Uint8Array>(
			resolve => {
				release = resolve;
			},
		);
		const dispose = vi.fn();
		const renderer: ProbeFaceRenderer = {
			autoClear: false,
			getRenderTarget: () => previous,
			getActiveCubeFace: () => 4,
			getActiveMipmapLevel: () => 2,
			getClearColor: result => result.copy( color ),
			getClearAlpha: () => 1,
			setClearColor: vi.fn(),
			setRenderTarget: vi.fn(),
			render: ( _, camera ) => {
				expect(
					camera.getWorldDirection( new Vector3() )
						.distanceTo( new Vector3( 0, 1, 0 ) ),
				)
					.toBeLessThan( 1e-6 );
				expect( camera.up.toArray() ).toEqual( [0, 0, -1] );
			},
			readRenderTargetPixelsAsync: target => {
				target.addEventListener( "dispose", dispose );
				return readback;
			},
		};
		const capture = CaptureProbeFace(
			renderer,
			new Scene(),
			new Vector3(),
			2,
			2,
			0.1,
			10,
			true,
		);
		expect( renderer.setRenderTarget )
			.toHaveBeenLastCalledWith( previous, 4, 2 );
		expect( renderer.setClearColor ).toHaveBeenLastCalledWith( color, 1 );
		expect( renderer.autoClear ).toBe( false );
		expect( dispose ).not.toHaveBeenCalled();
		release( pixels );
		expect( [...await capture].filter( ( _, index ) => index % 4 === 0 ) )
			.toEqual( [4, 3, 2, 1] );
		expect( dispose ).toHaveBeenCalledOnce();
	},
);
