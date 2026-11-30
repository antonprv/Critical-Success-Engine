// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import Renderer from "three/src/renderers/common/Renderer.js";
import WebGLBackend from "three/src/renderers/webgl-fallback/WebGLBackend.js";
// eslint-disable-next-line @cse/max-len -- a module path
import StandardNodeLibrary from "three/src/renderers/webgpu/nodes/StandardNodeLibrary.js";
import type { Texture } from "three/webgpu";
import { Glsl1NodeBuilder } from "./Glsl1NodeBuilder";

/** three.js's WebGL2 backend with GLSL ES 1.00 shaders. */
class WebGL1Backend extends WebGLBackend {
	public createNodeBuilder( object: unknown, renderer: unknown ): unknown {
		return new Glsl1NodeBuilder( object, renderer );
	}

	/** WebGL1 reads RGBA8 directly into CPU memory. */
	public async copyTextureToBuffer(
		texture: Texture, x: number, y: number, width: number, height: number,
		faceIndex: number,
	): Promise<Uint8Array> {
		const backend = this as unknown as {
			getContext(): WebGL2RenderingContext;
			get( texture: Texture ): {
				textureGPU?: WebGLTexture;
				glFormat?: number;
				glType?: number;
			};
		};
		const gl = backend.getContext();
		const { textureGPU, glFormat, glType } = backend.get( texture );

		if ( faceIndex !== 0 || !textureGPU || glFormat !== gl.RGBA || glType !== gl.UNSIGNED_BYTE ) {
			throw new Error( "WebGL1 readback requires an RGBA8 2D texture" );
		}

		const draw = gl.getParameter( gl.DRAW_FRAMEBUFFER_BINDING ) as WebGLFramebuffer | null;
		const read = gl.getParameter( gl.READ_FRAMEBUFFER_BINDING ) as WebGLFramebuffer | null;
		const framebuffer = gl.createFramebuffer();

		if ( !framebuffer ) {
			throw new Error( "Unable to allocate WebGL1 readback framebuffer" );
		}

		try {
			gl.bindFramebuffer( gl.FRAMEBUFFER, framebuffer );
			gl.framebufferTexture2D(
				gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, textureGPU, 0,
			);
			if ( gl.checkFramebufferStatus( gl.FRAMEBUFFER ) !== gl.FRAMEBUFFER_COMPLETE ) {
				throw new Error( "Incomplete WebGL1 readback framebuffer" );
			}
			const pixels = new Uint8Array( width * height * 4 );
			gl.readPixels( x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels );
			return pixels;
		} finally {
			gl.bindFramebuffer( gl.FRAMEBUFFER, draw );
			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, read );
			gl.deleteFramebuffer( framebuffer );
		}
	}
}

/**
 * three.js's renderer on WebGL1: its WebGL2 backend on a WebGL1 context
 * dressed as WebGL2 (`WebGL2On1`, given as `context`), drawing with GLSL ES
 * 1.00 - as WebGPURenderer is made with its WebGL2 backend.
 */
export class WebGL1Renderer extends Renderer {
	public readonly isWebGPURenderer = true;

	public constructor( parameters: Record<string, unknown> ) {
		super( new WebGL1Backend( parameters ), parameters );
		this.library = new StandardNodeLibrary();
	}
}
