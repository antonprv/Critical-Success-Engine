// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// eslint-disable-next-line @cse/max-len -- a module path
import GLSLNodeBuilder from "three/src/renderers/webgl-fallback/nodes/GLSLNodeBuilder.js";
// eslint-disable-next-line @cse/max-len -- a module path
import WGSLNodeBuilder from "three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js";
import {
	WebGPURenderer,
	type Camera,
	type Light,
	type Mesh,
	type Scene,
} from "three/webgpu";
import { Glsl1NodeBuilder } from "./WebGL1/Glsl1NodeBuilder";

/** A material's shaders, as the node system builds them. */
export interface Shaders {
	Vertex: string;
	Fragment: string;
}

/** GLSL ES 3.00, for WebGL2. */
export type GlslShaders = Shaders;

/** GLSL ES 1.00, for WebGL1. */
export type Glsl1Shaders = Shaders;

/** WGSL, for WebGPU. */
export type WgslShaders = Shaders;

/** What a node builder is given and gives back (not in three.js's types). */
interface Builder {
	scene: Scene;
	camera: Camera;
	material: unknown;
	lightsNode: unknown;
	vertexShader: string;
	fragmentShader: string;
	build(): void;
}

type BuilderClass = new ( mesh: Mesh, renderer: WebGPURenderer ) => unknown;

/** A canvas nothing is drawn on: the renderer needs one to exist. */
const NoCanvas = {
	style: {},
	width: 1,
	height: 1,
	// (never called: nothing listens on a canvas that isn't shown)
	addEventListener: Function.prototype,
	removeEventListener: Function.prototype,
};

const Offline = new Map<boolean, WebGPURenderer>();

/**
 * A renderer that only builds shaders: on WebGL2 or WebGPU, never started
 * (no GPU, so it works in Node too), its bind groups not shared.
 */
function OfflineRenderer( webgl: boolean ): WebGPURenderer {
	let renderer = Offline.get( webgl );

	if ( !renderer ) {
		renderer = new WebGPURenderer( {
			forceWebGL: webgl,
			canvas: NoCanvas as unknown as HTMLCanvasElement,
		} );
		( renderer as unknown as { _bindings?: unknown; } )._bindings =
			undefined;
		// no device to ask: none of the optional features (as the least GPU)
		( renderer as unknown as { hasFeature: () => boolean; } ).hasFeature =
			() => false;
		// what the GPUs drawn for do have: depth textures compared on sampling
		( renderer as unknown as { hasCompatibility: () => boolean; } )
			.hasCompatibility = () => true;
		Offline.set( webgl, renderer );
	}
	return renderer;
}

/** How the shaders are made. */
export interface GenerateOptions {
	/** As with the sun's shadow maps on (what receives them samples them). */
	Shadows?: boolean;
}

function Generate(
	Class: BuilderClass,
	webgl: boolean,
	mesh: Mesh,
	scene: Scene,
	camera: Camera,
	options: GenerateOptions,
): Shaders {
	const renderer = OfflineRenderer( webgl );

	renderer.shadowMap.enabled = options.Shadows ?? false;
	const builder = new Class( mesh, renderer ) as Builder;
	// the scene's lights, as a frame's render list would give them
	const lights: Light[] = [];

	scene.traverse( ( object ) => {
		if ( ( object as Light ).isLight ) {
			lights.push( object as Light );
		}
	} );
	builder.scene = scene;
	builder.camera = camera;
	builder.material = mesh.material;
	builder.lightsNode = renderer.lighting.getNode( scene ).setLights( lights );
	builder.build();
	return { Vertex: builder.vertexShader, Fragment: builder.fragmentShader };
}

/**
 * The GLSL ES 3.00 a mesh's material compiles to in a scene seen by a camera
 * (its lights count): TSL, through three.js's node system and its GLSL
 * generator, without a GPU - to look at, to compare, to test.
 */
export function GenerateGlsl(
	mesh: Mesh,
	scene: Scene,
	camera: Camera,
	options: GenerateOptions = {},
): GlslShaders {
	return Generate(
		GLSLNodeBuilder as unknown as BuilderClass,
		true,
		mesh,
		scene,
		camera,
		options,
	);
}

/** The WGSL (WebGPU) of the same: the same TSL, the other generator. */
export function GenerateWgsl(
	mesh: Mesh,
	scene: Scene,
	camera: Camera,
	options: GenerateOptions = {},
): WgslShaders {
	return Generate(
		WGSLNodeBuilder as unknown as BuilderClass,
		false,
		mesh,
		scene,
		camera,
		options,
	);
}

/** The GLSL ES 1.00 (WebGL1) of the same: GLSL ES 3.00 written down a step. */
export function GenerateGlsl1(
	mesh: Mesh,
	scene: Scene,
	camera: Camera,
	options: GenerateOptions = {},
): Glsl1Shaders {
	return Generate(
		Glsl1NodeBuilder as unknown as BuilderClass,
		true,
		mesh,
		scene,
		camera,
		options,
	);
}
