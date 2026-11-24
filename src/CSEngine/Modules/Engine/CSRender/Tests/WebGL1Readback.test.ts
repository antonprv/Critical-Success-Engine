import { expect, it, vi } from "vitest";
import { Mesh, Texture } from "three/webgpu";
import { Glsl1NodeBuilder } from "../Source/WebGL1/Glsl1NodeBuilder";
import { WebGL1Renderer } from "../Source/WebGL1/WebGL1Renderer";

function Readback() {
	const draw = {},
		read = {},
		framebuffer = {},
		gpu = {};
	const gl = {
		FRAMEBUFFER: 0x8d40, READ_FRAMEBUFFER: 0x8ca8,
		DRAW_FRAMEBUFFER_BINDING: 0x8ca6, READ_FRAMEBUFFER_BINDING: 0x8caa,
		FRAMEBUFFER_COMPLETE: 0x8cd5, COLOR_ATTACHMENT0: 0x8ce0,
		TEXTURE_2D: 0x0de1,
		RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
		createFramebuffer: vi.fn<() => object | null>()
			.mockReturnValue( framebuffer ),
		getParameter: vi.fn( ( key: number ) => key === 0x8ca6 ? draw : read ),
		bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn(),
		deleteFramebuffer: vi.fn(),
		checkFramebufferStatus: vi.fn().mockReturnValue( 0x8cd5 ),
		readPixels: vi.fn(
			(
				_x: number,
				_y: number,
				_w: number,
				_h: number,
				_format: number,
				_type: number,
				bytes: Uint8Array,
			) => {
				bytes.set( [12, 34, 56, 255] );
			},
		),
	};
	const renderer = new WebGL1Renderer( { canvas: {} } );
	const backend = renderer.backend as unknown as {
		getContext: () => unknown;
		get: ( texture: Texture ) => Record<string, unknown>;
		createNodeBuilder: (
			object: Mesh,
			renderer: WebGL1Renderer,
		) => unknown;
		copyTextureToBuffer: (
			texture: Texture,
			x: number,
			y: number,
			width: number,
			height: number,
			face: number,
		) => Promise<Uint8Array>;
	};
	vi.spyOn( backend, "getContext" ).mockReturnValue( gl );
	const texture = new Texture();
	const data = backend.get( texture );
	Object.assign(
		data,
		{ textureGPU: gpu, glFormat: gl.RGBA, glType: gl.UNSIGNED_BYTE },
	);
	const copy = ( face = 0 ) => backend.copyTextureToBuffer(
		texture,
		2,
		3,
		1,
		1,
		face,
	);

	return {
		gl,
		draw,
		read,
		framebuffer,
		gpu,
		data,
		texture,
		copy,
		renderer,
		backend,
	};
}

it(
	"reads tightly packed RGBA bytes and restores both framebuffer bindings",
	async () => {
		const {
			gl,
			draw,
			read,
			framebuffer,
			gpu,
			texture,
			copy,
			renderer,
			backend,
		} = Readback();
		const mesh = new Mesh();

		try {
			expect( backend.createNodeBuilder( mesh, renderer ) )
				.toBeInstanceOf( Glsl1NodeBuilder );
			await expect( copy() ).resolves
				.toEqual( Uint8Array.of( 12, 34, 56, 255 ) );
			expect( gl.framebufferTexture2D )
				.toHaveBeenCalledWith(
					gl.FRAMEBUFFER,
					gl.COLOR_ATTACHMENT0,
					gl.TEXTURE_2D,
					gpu,
					0,
				);
			expect( gl.readPixels )
				.toHaveBeenCalledWith(
					2,
					3,
					1,
					1,
					gl.RGBA,
					gl.UNSIGNED_BYTE,
					expect.any( Uint8Array ),
				);
			expect( gl.bindFramebuffer.mock.calls ).toEqual( [
				[gl.FRAMEBUFFER, framebuffer], [gl.FRAMEBUFFER, draw],
				[gl.READ_FRAMEBUFFER, read],
			] );
			expect( gl.deleteFramebuffer )
				.toHaveBeenCalledExactlyOnceWith( framebuffer );
		} finally {
			mesh.geometry.dispose();
			texture.dispose();
		}
	},
);

it(
	"rejects unsupported targets and releases an incomplete framebuffer",
	async () => {
		const {
			gl,
			data,
			draw,
			read,
			framebuffer,
			gpu,
			texture,
			copy,
		} = Readback();

		try {
			await expect( copy( 1 ) ).rejects.toThrow( "RGBA8 2D texture" );
			delete data["textureGPU"];
			await expect( copy() ).rejects.toThrow( "RGBA8 2D texture" );
			data["textureGPU"] = gpu;
			data["glFormat"] = 0;
			await expect( copy() ).rejects.toThrow( "RGBA8 2D texture" );
			data["glFormat"] = gl.RGBA;
			data["glType"] = 0;
			await expect( copy() ).rejects.toThrow( "RGBA8 2D texture" );
			expect( gl.createFramebuffer ).not.toHaveBeenCalled();
			data["glType"] = gl.UNSIGNED_BYTE;
			gl.createFramebuffer.mockReturnValueOnce( null );
			await expect( copy() ).rejects.toThrow( "Unable to allocate" );
			expect( gl.bindFramebuffer ).not.toHaveBeenCalled();
			gl.checkFramebufferStatus.mockReturnValueOnce( 0 );
			await expect( copy() ).rejects
				.toThrow( "Incomplete WebGL1 readback framebuffer" );
			expect( gl.readPixels ).not.toHaveBeenCalled();
			expect( gl.bindFramebuffer.mock.calls.slice( -2 ) ).toEqual( [
				[gl.FRAMEBUFFER, draw], [gl.READ_FRAMEBUFFER, read],
			] );
			expect( gl.deleteFramebuffer )
				.toHaveBeenCalledExactlyOnceWith( framebuffer );
		} finally {
			texture.dispose();
		}
	},
);
