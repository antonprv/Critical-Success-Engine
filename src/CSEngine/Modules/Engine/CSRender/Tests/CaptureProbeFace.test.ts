import { Color, RenderTarget, Scene, Vector3 } from "three/webgpu";
import { expect, it, vi } from "vitest";
import {
	CaptureProbeFace, type ProbeFaceRenderer,
} from "../Source/CaptureProbeFace.ts";

it(
	"validates captures and preserves top-down row order for a side face",
	async () => {
		const scene = new Scene(),
			position = new Vector3( 1, 2, 3 );
		const rows = Uint8Array.from( { length: 16 }, ( _, i ) => i );
		const render = vi.fn<ProbeFaceRenderer["render"]>();
		const read = vi.fn<ProbeFaceRenderer["readRenderTargetPixelsAsync"]>()
			.mockResolvedValueOnce( rows )
			.mockResolvedValueOnce( new Uint8Array( 12 ) );
		const renderer: ProbeFaceRenderer = {
			autoClear: false, getRenderTarget: () => null,
			getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
			getClearColor: color => color, getClearAlpha: () => 1,
			setClearColor: vi.fn(), setRenderTarget: vi.fn(),
			render, readRenderTargetPixelsAsync: read,
		};
		await expect(
			CaptureProbeFace( renderer, scene, position, 0, 0, 0.1, 10, false ),
		)
			.rejects.toThrow( "Invalid probe capture size or clip range" );
		expect( render ).not.toHaveBeenCalled();
		const output = await CaptureProbeFace(
			renderer,
			scene,
			position,
			0,
			2,
			0.1,
			10,
			false,
		);
		expect( [...output] )
			.toEqual( [4, 5, 6, 7, 0, 1, 2, 3, 12, 13, 14, 15, 8, 9, 10, 11] );
		const camera = render.mock.calls[0]![1];
		expect( camera.up.toArray() ).toEqual( [0, 1, 0] );
		expect(
			camera.getWorldDirection( new Vector3() )
				.distanceTo( new Vector3( 1, 0, 0 ) ),
		).toBeLessThan( 1e-6 );
		await expect(
			CaptureProbeFace( renderer, scene, position, 3, 2, 0.1, 10, false ),
		)
			.rejects.toThrow( "Expected tightly packed RGBA8 probe readback" );
		expect( render.mock.calls[1]![1].up.toArray() ).toEqual( [0, 0, 1] );
	},
);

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
