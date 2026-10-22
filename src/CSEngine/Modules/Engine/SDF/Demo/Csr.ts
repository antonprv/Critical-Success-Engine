// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The SDF demo on CSRender (?renderer=csr): the same scenes as on Babylon
// (Presets), the world drawn by the engine's own CSRender receiver - fed
// here as the SDF worker feeds it in a game: the chunks meshed in workers,
// the volume sampled whole and again where edits change it, the dynamic
// edits packed every frame. ?gpu=webgpu|webgl2|webgl1 picks the backend;
// ?tier=mesh the mesh tier, else tier B (the world ray marched; ?res= the
// volume's texels along its longest side, 160 by default).

import { Euler, Quaternion, Vector3 } from "three/webgpu";
import { BackendChoiceOf, CsRenderer, CsScene, type CsPose } from "@cse/render";
import {
	CreateAabb,
	CreateMeshWorker,
	Expanded as Grown,
	FormulaBase,
	DenseSdfGrid,
	EditList,
	FindStandingPlace,
	GroundPlane,
	SdfBakedLayer,
	SdfDynamicEdits,
	SdfField,
	SdfMeshWorkers,
	SdfOp,
	SdfShape,
	SdfSparseLayer,
	SdfVolume,
	type Aabb,
	SdfWorld,
	type SdfDynamicEdit,
} from "../Source/Index";
import { CsSdfRenderReceiver } from "../Source/Csr/Index";
import type { SdfVolumeData } from "../Source/Render/SdfVolumeTexture";
import { RollingBalls, SplatThrower } from "./Behaviours";
import { preset } from "./Presets";

const params = new URLSearchParams( location.search );
const canvas = document.getElementById( "view" ) as HTMLCanvasElement;

/**
 * An orbit around a target, as Babylon's arc rotate camera: alpha, beta,
 * radius.
 */
class Orbit {
	public constructor(
		public Alpha: number,
		public Beta: number,
		public Radius: number,
		public readonly Target: Vector3,
	) {
	}

	public Apply( scene: CsScene ): void {
		const { Alpha: a, Beta: b, Radius: r, Target: t } = this;

		scene.Camera.position.set(
			t.x + r * Math.cos( a ) * Math.sin( b ),
			t.y + r * Math.cos( b ),
			t.z + r * Math.sin( a ) * Math.sin( b ),
		);
		scene.Camera.lookAt( t );
		scene.Camera.updateMatrixWorld();
	}

	/** Drag turns, the wheel comes nearer or goes away. */
	public Attach( element: HTMLElement ): void {
		let last: [ number, number ] | null = null;

		element.addEventListener( "pointerdown", ( event ) => {
			last = [ event.clientX, event.clientY ];
			element.setPointerCapture( event.pointerId );
		} );
		element.addEventListener( "pointerup", () => {
			last = null;
		} );
		element.addEventListener( "pointermove", ( event ) => {
			if ( last ) {
				this.Alpha += ( event.clientX - last[0] ) * 0.008;
				this.Beta = Math.min(
					Math.max(
						this.Beta - ( event.clientY - last[1] ) * 0.008,
						0.05,
					),
					Math.PI - 0.05,
				);
				last = [ event.clientX, event.clientY ];
			}
		} );
		element.addEventListener( "wheel", ( event ) => {
			this.Radius *= Math.exp( event.deltaY * 0.001 );
			event.preventDefault();
		}, { passive: false } );
	}
}

/**
 * The grid's slices that changed (or the whole of it), as the SDF worker sends
 * a volume.
 */
function VolumeOf(
	grid: DenseSdfGrid,
	first = 0,
	last = grid.Resolution[2] - 1,
): SdfVolumeData {
	const slice = grid.Resolution[0] * grid.Resolution[1] * 4;

	return {
		Data: grid.Data.slice( first * slice, ( last + 1 ) * slice ),
		Resolution: grid.Resolution,
		Min: grid.Min,
		Spacing: grid.Spacing,
		Range: grid.Range,
		First: first,
	};
}

const Pose = (
	x: number,
	y: number,
	z: number,
	rotation = new Quaternion(),
): CsPose => [ x, y, z, rotation.x, rotation.y, rotation.z, rotation.w ];

async function Start(): Promise<void> {
	const renderer = await CsRenderer.Create(
		canvas,
		{ Backend: BackendChoiceOf( params.get( "gpu" ) ) },
	);
	const scene: CsScene = new CsScene( {
		Compile: ( mesh ): Promise<void> => renderer.Compile( mesh, scene ),
		Batches: renderer.Backend === "WebGL1" ? "Merged" : "Batched",
	} );
	const view0 = params.get( "cam" )?.split( "," )
		.map( Number );
	const orbit = new Orbit(
		view0?.[0] ?? preset.Camera[0],
		view0?.[1] ?? preset.Camera[1],
		view0?.[2] ?? preset.Camera[2],
		view0 && view0.length >= 6
			? new Vector3( view0[3]!, view0[4]!, view0[5]! )
			: new Vector3( ...preset.Camera[3] ),
	);
	const Resize = (): void => {
		// ?dpr=0.5: drawn at half the device's pixels each way (the
		// end-to-end checks of tier B on SwiftShader, the CPU's rasterizer)
		renderer.Resize(
			canvas.clientWidth,
			canvas.clientHeight,
			devicePixelRatio * Number( params.get( "dpr" ) ?? 1 ),
		);
		scene.SetAspect( canvas.clientWidth / canvas.clientHeight );
	};

	Resize();
	window.addEventListener( "resize", Resize );
	if ( preset.Interactive ) {
		orbit.Attach( canvas );
	}
	// Babylon's camera: 0.8 rad up and down
	scene.Camera.fov = 0.8 * 180 / Math.PI;
	scene.Camera.updateProjectionMatrix();
	scene.SetClearColor( 0.08, 0.1, 0.14 );
	scene.Lights.SetSky( [ 1, 1, 1 ], [ 0.25, 0.25, 0.3 ], 0.65 * Math.PI );
	scene.Lights.SetSun( preset.Sun, [ 1, 1, 1 ], 0.7 * Math.PI );

	// the editor's build: all of it baked into one sampled base
	const edits = new EditList();

	for ( const edit of preset.Edits ) {
		edits.Add( edit );
	}
	const field = new SdfField(
		edits,
		preset.Ground === null ? null : new GroundPlane( preset.Ground, 0 ),
	);
	const world = new SdfWorld( preset.Base
		? new SdfSparseLayer( preset.Base, preset.BakeSpacing ?? 0.1 )
		: SdfBakedLayer.Bake(
			field,
			{ Bounds: preset.Bake, Spacing: preset.BakeSpacing ?? 0.1 },
		), { MaxEdits: 8 } );

	// a world without a known floor (a fractal): the camera on a place to
	// stand near the focus, a lantern over it
	if ( preset.Base ) {
		const place = view0
			? null
			: FindStandingPlace( world.Field, preset.Focus, { Radius: 30 } );

		if ( place ) {
			scene.Spawn(
				9000,
				{ Kind: "Capsule", Radius: 0.35, Height: 1.8 },
				Pose(
					place.Position[0],
					place.Position[1] + 0.9,
					place.Position[2],
				),
			);
			orbit.Target.set(
				place.Position[0],
				place.Position[1] + 1.5,
				place.Position[2],
			);
			orbit.Radius = 9;
			for ( let k = 0; k < 64; k++ ) {
				const alpha = k * 2.39996;
				const beta = 0.6 + ( k % 8 ) * 0.1;
				const dir: [ number, number, number ] = [
					Math.cos( alpha ) * Math.sin( beta ),
					Math.cos( beta ),
					Math.sin( alpha ) * Math.sin( beta ),
				];

				if ( !world.Field.Raycast( orbit.Target.toArray(), dir, 10 ) ) {
					orbit.Alpha = alpha;
					orbit.Beta = beta;
					break;
				}
			}
		}
		scene.Lights.Add(
			1,
			{
				Kind: "Point",
				Position: orbit.Target.toArray(),
				Color: [ 1, 0.85, 0.65 ],
				Intensity: 1.4 * Math.PI,
				Range: 30,
			},
		);
	}

	// in play: dynamic edits - drawn by the GPU, never written anywhere
	const dynamic = new SdfDynamicEdits();

	for ( const still of preset.Still ?? [] ) {
		dynamic.Add( still );
	}
	const hole: SdfDynamicEdit | null = preset.Hole
		? dynamic.Add( preset.Hole )
		: null;

	// meshes crossing the SDF shapes: the depth test sorts them
	const tilt = new Quaternion().setFromEuler(
		new Euler( 0.4, 0.7, 0, "YXZ" ),
	);

	preset.Cubes.forEach( ( [ x, y, z, size ], i ) => {
		scene.Spawn(
			100 + i,
			{ Kind: "Box", Size: [ size, size, size ] },
			Pose( x, y, z, preset.Tilted ? tilt : undefined ),
			[ 0.25, 0.75, 0.95 ],
		);
	} );
	const balls = Array.from( { length: preset.Balls ?? 0 }, ( _, i ) => {
		scene.Spawn(
			200 + i,
			{ Kind: "Sphere", Diameter: 0.6 },
			Pose( 0, 0, 0 ),
			[ 0.9, 0.45, 0.2 ],
		);
		return {
			Id: 200 + i,
			Rotation: new Quaternion(),
			position: { x: 0, z: 0 },
		};
	} );
	const thrower = preset.SplatsFrom
		? new SplatThrower(
			world,
			dynamic,
			preset.SplatsFrom,
			0.12,
			0.22,
			preset.SplatsCarve ?? false,
		)
		: null;

	// the world as a game's SDF worker hands it to the render worker
	const meshTier = params.get( "tier" ) === "mesh";
	// ?cone=0: tier B's rays all from the box (no cone march; never on WebGL1)
	const receiver = new CsSdfRenderReceiver( scene, {
		Tier: meshTier ? "Mesh" : "March",
		// one map, as the Babylon page's shadow generator
		ShadowCascades: 1,
		Cone: params.get( "cone" ) !== "0" && renderer.Backend !== "WebGL1",
	} );
	// tier B marches the volume alone: no chunks
	const chunks = meshTier ? new SdfMeshWorkers( world, {
		CellSize: Number( params.get( "cell" ) ?? 0.2 ),
		ChunkCells: 20,
		Radius: Number( params.get( "radius" ) ?? 2 ),
		Levels: Number( params.get( "levels" ) ?? preset.Levels ?? 1 ),
		...params.get( "skirts" ) === "0" ? { Skirts: false } : {},
	}, CreateMeshWorker ) : null;
	const grid = new DenseSdfGrid(
		world.Field,
		preset.Volume,
		meshTier ? 96 : Number( params.get( "res" ) ?? 160 ),
	);
	const epoch = 1;

	receiver.Handle(
		{
			Type: "begin",
			Epoch: epoch,
			Settings: {
				Shadows: preset.Shadows,
				...preset.Grass ? { Grass: preset.Grass } : {},
			},
		},
	);
	// a formula world on tier B: the formula marched as it is (no grid);
	// ?box=16: marched only this far round the camera's target
	const under = world.Base instanceof SdfSparseLayer
		? world.Base.Under
		: null;
	const formula = !meshTier && under instanceof FormulaBase;

	// ?bricks=1: the world in bricks (sdf-design.md 5)
	const bricks = !meshTier && !formula && params.get( "bricks" ) === "1";

	if ( bricks ) {
		receiver.SetBricks(
			Bricks(
				world.Field,
				preset.Volume,
				Number( params.get( "res" ) ?? 160 ),
			),
		);
	} else if ( formula ) {
		const box = params.get( "box" )
			? Grown(
				CreateAabb(
					...orbit.Target.toArray(),
					...orbit.Target.toArray(),
				),
				Number( params.get( "box" ) ),
			)
			: preset.Volume;

		receiver.SetFormula( under, box, 0.05 );
	} else {
		receiver.Handle(
			{ Type: "volume", Epoch: epoch, Volume: VolumeOf( grid ) },
		);
	}
	chunks?.CenterOn( ...preset.Focus );

	let moving = preset.Moving;
	const holeBox = document.getElementById( "hole" ) as HTMLInputElement;

	holeBox.checked = moving;
	holeBox.onchange = () => {
		moving = holeBox.checked;
	};

	const stats = document.getElementById( "stats" )!;
	let time = 0;
	let last = performance.now();
	let frames = 0;
	let lastReport = last;
	/**
	 * The frame as last drawn, kept once a probe asked for it (the canvas is
	 * read in the task that drew it: WebGPU keeps no drawing buffer), so
	 * the next probes read it at once, as the Babylon page's do.
	 */
	const shot = new OffscreenCanvas( 1, 1 ).getContext(
		"2d",
		{ willReadFrequently: true },
	)!;
	let keep = false;
	let kept = false;
	const waiting: Array<() => void> = [];

	const Frame = (): void => {
		// two frames still on the GPU: none more queued (as the engine's
		// render worker; a slow GPU would have the queue grow without end)
		if ( renderer.GpuBusy( 2 ) ) {
			requestAnimationFrame( Frame );
			return;
		}
		const now = performance.now();
		// (not capped, as Babylon's frame time: a slow page plays on as fast)
		const dt = ( now - last ) / 1000;

		last = now;
		time += dt;
		if ( moving && hole ) {
			dynamic.Update(
				hole.Id,
				{
					Position: [
						Math.sin( time * 0.7 ) * 3.5,
						0.2,
						Math.cos( time * 0.7 ) * 3.5,
					],
				},
			);
		}
		if ( preset.Follow ) {
			chunks?.CenterOn( orbit.Target.x, orbit.Target.y, orbit.Target.z );
		}
		balls.forEach( ( ball, i ) => {
			const [ x, z ] = RollingBalls.Path( i, time );
			const [ px, pz ] = RollingBalls.Path( i, time - 0.05 );

			// rolling: about the axis across its way, its path over its radius
			ball.Rotation.premultiply(
				new Quaternion().setFromEuler(
					new Euler(
						( z - pz ) / 0.3 * dt / 0.05,
						0,
						-( x - px ) / 0.3 * dt / 0.05,
					),
				),
			);
			scene.SetPose(
				ball.Id,
				Pose( x, ( preset.Ground ?? 0 ) + 0.3, z, ball.Rotation ),
			);
			ball.position = { x, z };
		} );
		thrower?.Update( dt );
		const update = chunks?.Update();

		if ( update && ( update.Built.length > 0
			|| update.Removed.length > 0 ) ) {
			receiver.Handle(
				{
					Type: "chunks",
					Epoch: epoch,
					Built: update.Built,
					Removed: update.Removed,
				},
			);
		}
		if ( !formula && !bricks && grid.Refresh() > 0 ) {
			receiver.Handle(
				{
					Type: "volume",
					Epoch: epoch,
					Volume: VolumeOf( grid, ...grid.Written ),
				},
			);
		}
		receiver.SetDynamic( dynamic.Packed() );
		const lantern = scene.Lights.Points[0];

		lantern?.position.set(
			orbit.Target.x,
			orbit.Target.y + 1,
			orbit.Target.z,
		);
		orbit.Apply( scene );
		renderer.Render( scene );
		if ( keep ) {
			shot.canvas.width = canvas.width;
			shot.canvas.height = canvas.height;
			shot.drawImage( canvas, 0, 0 );
			kept = true;
			waiting.splice( 0 ).forEach( ( go ) => go() );
		}
		frames++;
		if ( now - lastReport > 500 ) {
			stats.textContent = [
				`CSRender (${ renderer.Backend }), `
					+ ( meshTier ? "mesh tier" : "tier B" ),
				`${ ( frames * 1000 / ( now - lastReport ) ).toFixed( 0 ) } `
					+ "fps",
				`recent edits ${ world.Edits.Count }, `
					+ `dynamic ${ dynamic.Count }`,
				chunks
					? `chunks ${ receiver.Layer.Count }, `
						+ `pending ${ chunks.Pending }`
					: `grid ${ grid.Resolution.join( "x" ) }`,
			].join( "\n" );
			frames = 0;
			lastReport = now;
		}
		requestAnimationFrame( Frame );
	};

	requestAnimationFrame( Frame );

	// a double click digs where the ray meets the world: a recent edit
	canvas.addEventListener( "dblclick", ( event ) => {
		const ndc = new Vector3(
			event.offsetX / canvas.clientWidth * 2 - 1,
			1 - event.offsetY / canvas.clientHeight * 2,
			0.5,
		);
		const origin = scene.Camera.position.clone();
		const direction = ndc.unproject( scene.Camera ).sub( origin )
			.normalize();
		const hit = world.Field.Raycast(
			origin.toArray(),
			direction.toArray(),
			200,
		);

		if ( hit ) {
			world.Add(
				{
					Shape: SdfShape.Sphere,
					Op: SdfOp.SmoothSubtract,
					Position: hit.Position,
					Params: [ 0.7, 0, 0, 0 ],
					SmoothK: 0.15,
					MaterialId: 6,
				},
			);
		}
	} );

	/** The frame as drawn: a part of it, read from the kept copy. */
	const Read = async (
		x: number,
		y: number,
		width: number,
		height: number,
	): Promise<Uint8ClampedArray> => {
		if ( !kept ) {
			keep = true;
			await new Promise<void>( ( go ) => waiting.push( go ) );
		}
		return shot.getImageData( x, y, width, height ).data;
	};

	// for the end-to-end checks, as the Babylon page's
	Object.assign( window, {
		sdfProbe: {
			/**
			 * The colour drawn where a world point lands on screen (0..1 a
			 * channel).
			 */
			async Pixel( x: number, y: number, z: number ): Promise<number[]> {
				const at = new Vector3( x, y, z ).project( scene.Camera );
				const px = Math.round( ( at.x * 0.5 + 0.5 ) * canvas.width );
				const py = Math.round( ( 0.5 - at.y * 0.5 ) * canvas.height );
				const pixel = await Read( px, py, 1, 1 );

				return [ ...pixel.slice( 0, 3 ) ].map( ( v ) => v / 255 );
			},
			get Pending(): number {
				return chunks?.Pending ?? 0;
			},
			/**
			 * Whether the GPU drew the same surface the CPU's field has (as the
			 * Babylon page's): on a grid of pixels, a hit on screen (not the
			 * clear colour) against a ray marched through the pixel on the CPU,
			 * reading no detail finer than the pixel.
			 */
			async Agreement( columns: number, rows: number ): Promise<
				{ Samples: number; Gpu: number; Cpu: number; Disagree: number; }
			> {
				const width = canvas.width;
				const height = canvas.height;
				const pixels = await Read( 0, 0, width, height );
				// the clear colour as drawn (sRGB bytes)
				const clear = [ 0.08, 0.1, 0.14 ];
				const angle = Math.tan( scene.Camera.fov * Math.PI / 360 )
					* 2
					/ height;
				const box = preset.Volume;
				const result = { Samples: 0, Gpu: 0, Cpu: 0, Disagree: 0 };
				const o = scene.Camera.position;

				for ( let j = 0; j < rows; j++ ) {
					for ( let i = 0; i < columns; i++ ) {
						const x = Math.floor( ( i + 0.5 ) * width / columns );
						const y = Math.floor( ( j + 0.5 ) * height / rows );
						const at = ( y * width + x ) * 4;
						const gpu = Math.abs( pixels[at]! / 255 - clear[0]! )
						+ Math.abs( pixels[at + 1]! / 255 - clear[1]! )
							+ Math.abs(
								pixels[at + 2]! / 255 - clear[2]!,
							) > 0.05;
						const d = new Vector3(
							( x + 0.5 ) / width * 2 - 1,
							1 - ( y + 0.5 ) / height * 2,
							0.5,
						).unproject( scene.Camera )
							.sub( o )
							.normalize();
						let t = 0;
						let cpu = false;

						for ( let step = 0; step < 400; step++ ) {
							const px = o.x + d.x * t;
							const py = o.y + d.y * t;
							const pz = o.z + d.z * t;

							if ( px < box[0]!
								|| py < box[1]!
								|| pz < box[2]!
								|| px > box[3]!
								|| py > box[4]!
								|| pz > box[5]! ) {
								break;
							}
							const detail = t * angle;
							const distance = world.Base.Distance(
								px,
								py,
								pz,
								detail,
							);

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
		},
		sdfReady: true,
		sdfDemo: {
			scene, renderer, receiver, world, dynamic, chunks,
			Layers: () => ( {
				grass: receiver.Grass,
				balls: { Balls: balls },
				thrower,
			} ),
		},
	} );
}

Start().catch( ( error: Error ) => {
	document.title = `failed: ${ error.message }`;
	console.error( error );
} );

/**
 * The world over a box in bricks of the dense grid's spacing (`texels` along
 * its longest axis), the map's window around it, all built at once (as the
 * Babylon page's).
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
