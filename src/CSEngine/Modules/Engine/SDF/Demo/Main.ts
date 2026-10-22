// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The SDF demo (sdf-design.md 15, M0 criterion): Babylon cubes and SDF shapes
// in one scene, sorted by depth both ways, shadowing and occluding each other.
// The "editor" edits are baked into the world's base; in play, a hole moves
// through it (a dynamic edit: drawn by the GPU, never written anywhere) and a
// double click digs (recent edits; the oldest fold into the base). The mesh
// tier is meshed in workers. ?tier=mesh shows the mesh tier, ?view=0..3 the
// debug views, ?hole=0 stops the hole, ?shadows=0 turns the shadow map off,
// ?cone=16,8 sets the cone march's tiles (?cone= turns it off), ?levels=
// the mesh tier's levels of detail (?skirts=0 without skirts), ?cam=alpha,
// beta,radius[,x,y,z] another view. ?scene=lod is a land for the levels,
// ?fly=8 flies the camera over it at 8 m/s; ?checker=0 marches every pixel
// (no checkerboard).
// ?scene=depth and ?scene=light are the end-to-end checks' still scenes
// (Presets).

import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
// scene.createPickingRay, for digging
import "@babylonjs/core/Culling/ray";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCapsule } from "@babylonjs/core/Meshes/Builders/capsuleBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
	ChooseTier,
	CreateAabb,
	Expanded as Grown,
	CreateMeshWorker,
	DenseSdfGrid,
	DetectCapabilities,
	EditList,
	GroundPlane,
	SdfBakedLayer,
	SdfSparseLayer,
	FindStandingPlace,
	FormulaBase,
	SdfField,
	SdfMeshWorkers,
	SdfOp,
	type SdfDynamicEdit,
	SdfShape,
	SdfTier,
	SdfVolume,
	SdfWorld,
	type Aabb,
} from "../Source/Index";
import { RollingBalls, SplatThrower } from "./Behaviours";
import { preset } from "./Presets";
import {
	DefaultPalette,
	FsrUpscaler,
	SdfGrassLayer,
	SdfMeshLayer,
	SdfRaymarchLayer,
	SdfRenderContext,
	SdfVolumeTexture,
	type SdfDebugView,
	SdfFormulaVolume,
	type RaymarchLayerOptions,
} from "../Source/Render/Index";

const params = new URLSearchParams( location.search );

const canvas = document.getElementById( "view" ) as HTMLCanvasElement;
const engine = new Engine( canvas, true, { preserveDrawingBuffer: true } );
const scene = new Scene( engine );

// the engine's convention; ?lh=1 checks Babylon's default too
scene.useRightHandedSystem = params.get( "lh" ) !== "1";
scene.clearColor = new Color4( 0.08, 0.1, 0.14, 1 );

// ?rs=0.5: the frame drawn at half the screen's size, brought up by FSR 1
// (?sharp=: RCAS's stops, -1 none)
const upscaler = params.get( "rs" )
	? new FsrUpscaler( scene, {
		Scale: Number( params.get( "rs" ) ),
		Sharpness: Number( params.get( "sharp" ) ?? 0.25 ),
	} )
	: null;

// ?cam=alpha,beta,radius,x,y,z: another view of the preset
const view0 = params.get( "cam" )?.split( "," )
	.map( Number );
const camera = new ArcRotateCamera(
	"camera",
	view0?.[0] ?? preset.Camera[0],
	view0?.[1] ?? preset.Camera[1],
	view0?.[2] ?? preset.Camera[2],
	view0 && view0.length >= 6
		? new Vector3( view0[3]!, view0[4]!, view0[5]! )
		: new Vector3( ...preset.Camera[3] ),
	scene,
);

camera.minZ = 0.05;
if ( preset.Interactive ) {
	camera.attachControl( canvas, true );
}

const sky = new HemisphericLight( "sky", new Vector3( 0.2, 1, 0.1 ), scene );

sky.intensity = 0.65;
sky.groundColor = new Color3( 0.25, 0.25, 0.3 );

const sun = new DirectionalLight( "sun", new Vector3( ...preset.Sun ), scene );

sun.intensity = 0.7;
// where the shadow map looks from (its extents follow the casters)
sun.position = new Vector3( ...preset.Sun ).scale( -20 );

// what the SDF world shares with the cubes: the sun's shadow map, the
// occlusion both ways and the dynamic edits
const context = new SdfRenderContext( scene, { Shadows: preset.Shadows } );
const edits = new EditList();

for ( const edit of preset.Edits ) {
	edits.Add( edit );
}

const field = new SdfField(
	edits,
	preset.Ground === null ? null : new GroundPlane( preset.Ground, 0 ),
);

// the editor's build: all of it baked into one sampled base
const bakeStart = performance.now();
const world = new SdfWorld( preset.Base
	? new SdfSparseLayer( preset.Base, preset.BakeSpacing ?? 0.1 )
	: SdfBakedLayer.Bake( field, {
		Bounds: preset.Bake,
		Spacing: preset.BakeSpacing ?? 0.1,
	} ), { MaxEdits: 8 } );
const bakeMs = performance.now() - bakeStart;

// a world without a known floor (a fractal): the camera on a place to
// stand near the focus, a lantern over it (the sun can't reach in)
if ( preset.Base ) {
	const place = view0
		? null
		: FindStandingPlace( world.Field, preset.Focus, { Radius: 30 } );

	if ( place ) {
		// someone standing there, seen from above and behind
		const body = CreateCapsule(
			"player",
			{ height: 1.8, radius: 0.35 },
			scene,
		);

		body.position.set(
			place.Position[0],
			place.Position[1] + 0.9,
			place.Position[2],
		);
		camera.target = new Vector3( ...place.Position )
			.addInPlaceFromFloats( 0, 1.5, 0 );
		camera.radius = 9;
		// the first view down at it no wall stands in front of
		for ( let k = 0; k < 64; k++ ) {
			const alpha = k * 2.39996;
			const beta = 0.6 + ( k % 8 ) * 0.1;
			const dir: [ number, number, number ] = [
				Math.cos( alpha ) * Math.sin( beta ),
				Math.cos( beta ),
				Math.sin( alpha ) * Math.sin( beta ),
			];

			if ( !world.Field.Raycast(
				camera.target.asArray() as [ number, number, number ],
				dir,
				10,
			) ) {
				camera.alpha = alpha;
				camera.beta = beta;
				break;
			}
		}
	}

	const lantern = new PointLight( "lantern", camera.target.clone(), scene );

	lantern.diffuse = new Color3( 1, 0.85, 0.65 );
	lantern.intensity = 1.4;
	lantern.range = 30;
	scene.onBeforeRenderObservable.add( () => {
		lantern.position.copyFrom( camera.target )
			.addInPlaceFromFloats( 0, 1, 0 );
	} );
}

// in play: a dynamic edit - drawn by the GPU, never written anywhere
for ( const still of preset.Still ?? [] ) {
	context.Dynamic.Add( still );
}

const hole: SdfDynamicEdit | null = preset.Hole
	? context.Dynamic.Add( preset.Hole )
	: null;

// Babylon meshes crossing the SDF shapes: the depth test sorts them
const cubeMaterial = new StandardMaterial( "cube", scene );

cubeMaterial.diffuseColor = new Color3( 0.25, 0.75, 0.95 );
for ( const [ x, y, z, size ] of preset.Cubes ) {
	const cube = CreateBox( "cube", { size }, scene );

	cube.position.set( x, y, z );
	if ( preset.Tilted ) {
		cube.rotation.set( 0.4, 0.7, 0 );
	}
	cube.material = cubeMaterial;
}

const gl = ( engine as unknown as { _gl: WebGL2RenderingContext; } )._gl;
const auto = ChooseTier( DetectCapabilities( gl, "gpu" in navigator ) );
let tier = params.get( "tier" ) === "mesh" ? SdfTier.Mesh
	: params.get( "tier" ) === "gl" ? SdfTier.Gl
		: auto.Tier;
let marched: SdfRaymarchLayer | null = null;

/** The second variant of an A/B measurement (?ab=). */
let marchedB: SdfRaymarchLayer | null = null;
let meshed: SdfMeshLayer | null = null;
let volume: { Grid: DenseSdfGrid; Texture: SdfVolumeTexture; } | null = null;
let grass: SdfGrassLayer | null = null;
/** The grid the grass grew over, and its version then. */
let grassGrid: DenseSdfGrid | null = null;
let grassVersion = -1;
const balls = preset.Balls
	? new RollingBalls( scene, preset.Balls, preset.Ground ?? 0 )
	: null;
const thrower = preset.SplatsFrom
	? new SplatThrower(
		world,
		context.Dynamic,
		preset.SplatsFrom,
		0.12,
		0.22,
		preset.SplatsCarve ?? false,
	)
	: null;
let view = Number( params.get( "view" ) ?? 0 ) as SdfDebugView;
const fly = Number( params.get( "fly" ) ?? 0 );
let flyAngle = 0;
/** The chunks that follow the camera's target (Preset.Follow). */
let following: SdfMeshWorkers | null = null;
let moving = preset.Moving;

function Show( next: SdfTier ): void {
	marched?.Dispose();
	meshed?.Dispose();
	following = null;
	volume?.Grid.Dispose();
	volume?.Texture.Dispose();
	marched = null;
	meshed = null;
	volume = null;
	grassGrid = null;
	grassVersion = -1;
	tier = next;
	if ( tier === SdfTier.Mesh ) {
		// ?cell=0.4, ?radius=1: the finest level's cell and its radius in
		// chunks
		const chunks = new SdfMeshWorkers( world, {
			CellSize: Number( params.get( "cell" ) ?? 0.2 ),
			ChunkCells: 20,
			Radius: Number( params.get( "radius" ) ?? 2 ),
			Levels: Number( params.get( "levels" ) ?? preset.Levels ?? 1 ),
			...params.get( "skirts" ) === "0" ? { Skirts: false } : {},
		}, CreateMeshWorker );

		const grid = new DenseSdfGrid( world.Field, preset.Volume, 96 );

		volume = {
			Grid: grid,
			Texture: SdfVolumeTexture.FromGrid( scene, grid ),
		};
		context.Volume = volume.Texture;
		grassGrid = grid;
		chunks.CenterOn( ...preset.Focus );
		following = chunks;
		meshed = new SdfMeshLayer( scene, chunks, {
			Context: context,
			Checkerboard: params.get( "checker" ) !== "0",
		} );
	} else {
		const res = Number( params.get( "res" ) ?? 160 );
		const under = world.Base instanceof SdfSparseLayer
			? world.Base.Under
			: null;
		// a formula world: the formula marched on the GPU as it is (no
		// grid); ?bricks=1: the world in bricks (sdf-design.md 5)
		const grid = under instanceof FormulaBase
			? new SdfFormulaVolume(
				scene,
				under,
				// ?box=16: marched only this far round the camera's target
				params.get( "box" )
					? Grown(
						CreateAabb(
							...camera.target.asArray(),
							...camera.target.asArray(),
						),
						Number( params.get( "box" ) ),
					)
					: preset.Volume,
				0.05,
			)
			: params.get( "bricks" ) === "1"
				? Bricks( world.Field, preset.Volume, res )
				: new DenseSdfGrid( world.Field, preset.Volume, res );

		// ?cone=16,8: the cone march's tiles (?cone=: none)
		const cone = params.get( "cone" );

		// ?ab=checker (light, scache, cone, memory, relax): a second layer
		// with that one
		// option the other way, shown in turn by sdfDemo.AB( 0 / 1 ) - two
		// variants measured in one page (the GPU's clocks differ between
		// launches more than most of what is measured)
		const ab = params.get( "ab" );
		const Options = ( flip: boolean ): RaymarchLayerOptions => {
			const checker = params.get( "checker" ) !== "0";
			const light = Number( params.get( "light" ) ?? 0.5 );
			const shadowCache = params.get( "scache" ) !== "0";

			return {
				Context: context,
				Checkerboard: flip && ab === "checker" ? !checker : checker,
				// ?light=0: no low-resolution shadows and occlusion
				LightResolution: flip && ab === "light" ? ( light > 0
					? 0
					: 0.5 ) : light,
				// ?scache=0: the box's shadow marched every frame
				ShadowCache: flip && ab === "scache"
					? !shadowCache
					: shadowCache,
				// ?memory=0: every corner marches from scratch
				Memory: ( params.get( "memory" ) !== "0" )
					!== ( flip && ab === "memory" ),
				// ?relax=1: no over-relaxation
				Relaxation: flip && ab === "relax"
					? 1
					: Number( params.get( "relax" ) ?? 1.6 ),
				...flip && ab === "cone"
					? { ConeTiles: cone === "" ? [ 8 ] : [] }
					: cone === null ? {} : {
						ConeTiles: cone.split( "," ).filter( Boolean )
							.map( Number ),
					},
			};
		};

		marched = new SdfRaymarchLayer( scene, grid, Options( false ) );
		if ( ab ) {
			marchedB = new SdfRaymarchLayer( scene, grid, Options( true ) );
			marchedB.Mesh.setEnabled( false );
			marchedB.DebugView = view;
		}
		marched.DebugView = view;
		// grass grows on the dense grid (not on bricks yet)
		grassGrid = grid instanceof DenseSdfGrid ? grid : null;
	}
}

Show( tier );

document.querySelectorAll<HTMLButtonElement>( "[data-tier]" )
	.forEach( ( button ) => {
		button.onclick = () => Show(
			button.dataset["tier"] === "mesh" ? SdfTier.Mesh : SdfTier.Gl,
		);
	} );
document.querySelectorAll<HTMLButtonElement>( "[data-view]" )
	.forEach( ( button ) => {
		button.onclick = () => {
			view = Number( button.dataset["view"] ) as SdfDebugView;
			if ( marched ) {
				marched.DebugView = view;
			}
		};
	} );

const holeBox = document.getElementById( "hole" ) as HTMLInputElement;

holeBox.checked = moving;
holeBox.onchange = () => {
	moving = holeBox.checked;
};

const stats = document.getElementById( "stats" )!;
let time = 0;
let frames = 0;
let lastReport = performance.now();
let lastWork = 0;

scene.onBeforeRenderObservable.add( () => {
	if ( moving && hole ) {
		time += engine.getDeltaTime() / 1000;
		context.Dynamic.Update( hole.Id, {
			Position: [
				Math.sin( time * 0.7 ) * 3.5,
				0.2,
				Math.cos( time * 0.7 ) * 3.5,
			],
		} );
	}

	const start = performance.now();

	const dt = engine.getDeltaTime() / 1000;

	// ?fly=8: the camera's target circles the land at 8 m/s (the levels
	// split and merge as it goes)
	if ( fly > 0 ) {
		flyAngle += fly * dt / 40;
		camera.target.set(
			Math.cos( flyAngle ) * 40,
			0,
			Math.sin( flyAngle ) * 40,
		);
	}
	if ( preset.Follow && following ) {
		following.CenterOn( camera.target.x, camera.target.y, camera.target.z );
	}
	balls?.Update( dt );
	thrower?.Update( dt );
	meshed?.Update();
	if ( volume && volume.Grid.Refresh() > 0 ) {
		volume.Texture.Update( volume.Grid.Data, ...volume.Grid.Written );
	}
	// the grass grows over the grid, again when it changed
	if ( preset.Grass && grassGrid && grassGrid.Version !== grassVersion ) {
		grass ??= new SdfGrassLayer(
			scene,
			context,
			preset.Grass,
			DefaultPalette,
		);
		grass.Scatter( grassGrid );
		grassVersion = grassGrid.Version;
	}
	lastWork = performance.now() - start;
} );

engine.runRenderLoop( () => {
	scene.render();
	frames++;

	const now = performance.now();

	if ( now - lastReport > 500 ) {
		stats.textContent = [
			`tier ${ tier } (auto: ${ auto.Tier }, ${ auto.Reason })`,
			`${ ( frames * 1000 / ( now - lastReport ) ).toFixed( 0 ) } fps`,
			`recent edits ${ world.Edits.Count }, version `
				+ `${ world.Edits.Version }, `
				+ `dynamic ${ context.Dynamic.Count }`,
			`base: ${ world.Base instanceof SdfBakedLayer
				? world.Base.BrickCount
				: world.Base.CellCount } bricks, baked in `
				+ `${ bakeMs.toFixed( 0 ) } ms`,
			meshed
				? `chunks ${ meshed.Count }, `
					+ `${ ( meshed.Triangles / 1000 ).toFixed( 0 ) }k `
					+ "triangles, main thread "
					+ `${ lastWork.toFixed( 2 ) } ms`
				: marched!.Bricks
					? `bricks ${ marched!.Bricks.Atlas.Used }, map `
						+ `${ marched!.Bricks.Map.Size }^3`
					: `grid ${ ( marched!.Grid as DenseSdfGrid ).Resolution
						.join( "x" ) }`,
		].join( "\n" );
		frames = 0;
		lastReport = now;
	}
} );

window.addEventListener( "resize", () => engine.resize() );

// a double click digs where the ray meets the world: a recent edit
canvas.addEventListener( "dblclick", ( event ) => {
	const ray = scene.createPickingRay(
		event.offsetX * engine.getHardwareScalingLevel(),
		event.offsetY * engine.getHardwareScalingLevel(),
		Matrix.Identity(),
		camera,
	);
	const hit = world.Field.Raycast(
		[ ray.origin.x, ray.origin.y, ray.origin.z ],
		[ ray.direction.x, ray.direction.y, ray.direction.z ],
		200,
	);

	if ( hit ) {
		world.Add( {
			Shape: SdfShape.Sphere,
			Op: SdfOp.SmoothSubtract,
			Position: hit.Position,
			Params: [ 0.7, 0, 0, 0 ],
			SmoothK: 0.15,
			MaterialId: 6,
		} );
	}
} );
/**
 * For the end-to-end check: the color drawn where a world point lands on
 * screen (0..1 per channel), and how many chunks still wait to be meshed.
 */
const probe = {
	async Pixel( x: number, y: number, z: number ): Promise<number[]> {
		const width = engine.getRenderWidth();
		const height = engine.getRenderHeight();
		const at = Vector3.Project(
			new Vector3( x, y, z ),
			Matrix.Identity(),
			scene.getTransformMatrix(),
			camera.viewport.toGlobal( width, height ),
		);
		const pixels = await engine.readPixels(
			Math.round( at.x ),
			Math.round( height - at.y ),
			1,
			1,
		) as Uint8Array;

		return [ ...pixels.slice( 0, 3 ) ].map( ( v ) => v / 255 );
	},
	get Pending(): number {
		return meshed?.Chunks?.Pending ?? 0;
	},
	/**
	 * Whether the GPU drew the same surface the CPU's field has: on a grid
	 * of pixels, a hit on screen (not the clear colour) against a ray
	 * marched through the pixel on the CPU, reading no detail finer than
	 * the pixel (as the GPU's march). Counts of each and of disagreements.
	 */
	async Agreement( columns: number, rows: number ): Promise<{
		Samples: number;
		Gpu: number;
		Cpu: number;
		Disagree: number;
	}> {
		const width = engine.getRenderWidth();
		const height = engine.getRenderHeight();
		const pixels = await engine.readPixels(
			0,
			0,
			width,
			height,
		) as Uint8Array;
		const clear = scene.clearColor;
		const angle = Math.tan( camera.fov / 2 ) * 2 / height;
		const box = preset.Volume;
		const result = { Samples: 0, Gpu: 0, Cpu: 0, Disagree: 0 };

		for ( let j = 0; j < rows; j++ ) {
			for ( let i = 0; i < columns; i++ ) {
				const x = Math.floor( ( i + 0.5 ) * width / columns );
				const y = Math.floor( ( j + 0.5 ) * height / rows );
				// rows from the bottom in the read pixels
				const at = ( ( height - 1 - y ) * width + x ) * 4;
				const gpu = Math.abs( pixels[at]! / 255 - clear.r )
					+ Math.abs( pixels[at + 1]! / 255 - clear.g )
					+ Math.abs( pixels[at + 2]! / 255 - clear.b ) > 0.05;
				const ray = scene.createPickingRay(
					x,
					y,
					Matrix.Identity(),
					camera,
				);
				const o = ray.origin;
				const d = ray.direction;
				let t = 0;
				let cpu = false;

				for ( let step = 0; step < 400; step++ ) {
					const px = o.x + d.x * t;
					const py = o.y + d.y * t;
					const pz = o.z + d.z * t;

					if ( px < box[0]! || py < box[1]! || pz < box[2]!
						|| px > box[3]! || py > box[4]! || pz > box[5]! ) {
						break;
					}

					const detail = t * angle;
					const distance = world.Base.Distance( px, py, pz, detail );

					if ( distance < Math.max( detail, 0.0025 ) ) {
						cpu = true;
						break;
					}
					t += Math.max( distance * 0.9, 0.005 );
				}
				result.Samples++;
				result.Gpu += gpu ? 1 : 0;
				result.Cpu += cpu ? 1 : 0;
				result.Disagree += gpu !== cpu ? 1 : 0;
			}
		}
		return result;
	},
};

Object.assign(
	window,
	{
		sdfProbe: probe,
		sdfReady: true,
		sdfDemo: {
			/** Shows variant A (0) or B (1) of ?ab=. */
			AB: ( which: number ): void => {
				marched?.Mesh.setEnabled( which === 0 );
				marchedB?.Mesh.setEnabled( which === 1 );
			},
			/**
			 * The GPU's milliseconds per frame: `count` frames drawn back to
			 * back, the queue drained before and after by a pixel read
			 * back - no vsync, no compositor (Scratch: bench2.mjs); `turn`
			 * turns the camera that much each frame.
			 */
			Bench: ( count: number, turn = 0 ): number => {
				const gl = engine._gl;
				const pixel = new Uint8Array( 4 );
				const Drain = (): void => gl.readPixels(
					0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel,
				);

				Drain();

				const start = performance.now();

				for ( let i = 0; i < count; i++ ) {
					// ( turn: radians a frame round the target, a moving view )
					camera.alpha += turn;
					scene.render();
				}
				Drain();
				return ( performance.now() - start ) / count;
			},
			scene,
			context,
			world,
			upscaler,
			Layers: () => ( {
				marched,
				meshed,
				volume,
				grass,
				thrower,
				balls,
			} ),
		},
	},
);

/**
 * The world over a box in bricks of the dense grid's spacing (`texels` along
 * its longest axis), the map's window around it, all built at once.
 */
function Bricks( field: SdfField, box: Aabb, texels: number ): SdfVolume {
	const size = Math.max(
		box[3]! - box[0]!,
		box[4]! - box[1]!,
		box[5]! - box[2]!,
	);
	const spacing = size / texels;
	const volume = new SdfVolume( field, {
		Spacing: spacing,
		// the box and a cell to spare on each side
		MapSize: Math.ceil( texels / 8 ) + 2,
		AtlasSize: [ 160, 160, 160 ],
		Budget: Infinity,
		Materials: true,
		// occlusion and soft shadows read the field this far out
		RangeSpacings: 8,
		// as the dense grid: only the box
		Bounds: box,
	} );

	volume.CenterOn(
		( box[0]! + box[3]! ) / 2,
		( box[1]! + box[4]! ) / 2,
		( box[2]! + box[5]! ) / 2,
		true,
	);
	volume.Update();
	volume.Budget = 256;
	return volume;
}
