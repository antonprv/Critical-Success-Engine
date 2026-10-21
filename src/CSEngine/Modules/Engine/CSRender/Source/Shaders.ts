// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// eslint-disable-next-line @cse/max-len -- a module path
import GLSLNodeBuilder from "three/src/renderers/webgl-fallback/nodes/GLSLNodeBuilder.js";
import {
	WebGPURenderer,
	type Camera,
	type Light,
	type Mesh,
	type Scene,
} from "three/webgpu";

/** A material's shaders in GLSL ES 3.00 (WebGL2), from the node system. */
export interface GlslShaders {
	Vertex: string;
	Fragment: string;
}

/** What GLSLNodeBuilder is given and gives back (not in three.js's types). */
interface Builder {
	scene: Scene;
	camera: Camera;
	material: unknown;
	lightsNode: unknown;
	vertexShader: string;
	fragmentShader: string;
	build(): void;
}

/** A canvas nothing is drawn on: the renderer needs one to exist. */
const NoCanvas = {
	style: {},
	width: 1,
	height: 1,
	// (never called: nothing listens on a canvas that isn't shown)
	addEventListener: Function.prototype,
	removeEventListener: Function.prototype,
};

let Offline: WebGPURenderer | null = null;

/**
 * A renderer that only builds shaders: on WebGL2, never started (no GPU, so
 * it works in Node too), its bind groups not shared.
 */
function OfflineRenderer(): WebGPURenderer {
	if ( !Offline ) {
		Offline = new WebGPURenderer( {
			forceWebGL: true,
			canvas: NoCanvas as unknown as HTMLCanvasElement,
		} );
		( Offline as unknown as { _bindings?: unknown; } )._bindings =
			undefined;
	}
	return Offline;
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
): GlslShaders {
	const renderer = OfflineRenderer();
	const builder = new GLSLNodeBuilder( mesh, renderer ) as unknown as Builder;

	builder.scene = scene;
	builder.camera = camera;
	builder.material = mesh.material;
	// the scene's lights, as a frame's render list would give them
	const lights: Light[] = [];

	scene.traverse( ( object ) => {
		if ( ( object as Light ).isLight ) {
			lights.push( object as Light );
		}
	} );
	builder.lightsNode = renderer.lighting.getNode( scene ).setLights( lights );
	builder.build();
	return { Vertex: builder.vertexShader, Fragment: builder.fragmentShader };
}
