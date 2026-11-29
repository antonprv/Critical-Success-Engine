// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The SDF demo's scenes (Main.ts); ?shadows=, ?hole=, ?formula=, ?scale=,
// ?ds= vary them.

import {
	CreateAabb,
	FormulaPresets,
	InvertedMandelbrot,
	ESdfOp,
	ESdfShape,
	type FSdfAabb,
	type FSdfBaseDescriptor,
	type FSdfDynamicInit,
	type FSdfEditInit,
	type FSdfGrassOptions,
} from "../Source/Index";

const params = new URLSearchParams( location.search );

/** What a demo scene is made of. */
export interface Preset {
	/** Arc rotate camera: alpha, beta, radius, target. */
	Camera: [ number, number, number, [ number, number, number ] ];
	Interactive: boolean;
	Sun: [ number, number, number ];
	Shadows: boolean;
	/** Height of the ground plane; null: none. */
	Ground: number | null;
	/** The editor's edits, baked into the base. */
	Edits: FSdfEditInit[];
	Bake: FSdfAabb;
	/** What the ray marcher (and the mesh tier's proxies) sample. */
	Volume: FSdfAabb;
	/** Cubes (meshes): x, y, z, size. */
	Cubes: Array<readonly [ number, number, number, number ]>;
	Tilted: boolean;
	/** A dynamic edit (moving unless ?hole=0). */
	Hole: FSdfDynamicInit | null;
	Moving: boolean;
	/** Where the mesh tier meshes. */
	Focus: [ number, number, number ];
	/** Splat grass, balls rolling over it, a thrower of splats. */
	Grass?: FSdfGrassOptions;
	Balls?: number;
	SplatsFrom?: [ number, number, number ];
	/** The splats thrown carve (craters, holes) instead of sticking. */
	SplatsCarve?: boolean;
	/** More dynamic edits, standing still. */
	Still?: FSdfDynamicInit[];
	/** The base's sample spacing (default 0.1). */
	BakeSpacing?: number;
	/** The mesh tier's levels of detail (?levels= overrides; default 1). */
	Levels?: number;
	/** The mesh tier meshes around the camera's target as it moves. */
	Follow?: boolean;
	/**
	 * An analytic base without bounds (a fractal) instead of the baked
	 * edits: old edits fold into a sparse layer over it.
	 */
	Base?: FSdfBaseDescriptor;
}

export const Presets: Record<string, Preset> = {
	// the editor's world: ground, a blob of smoothly joined shapes, a tunnel;
	// cubes crossing it; a hole circling through it
	showcase: {
		Camera: [ -Math.PI / 2.6, 1.05, 17, [ 0, 1, 0 ] ],
		Interactive: true,
		Sun: [ -0.4, -1, -0.5 ],
		Shadows: params.get( "shadows" ) !== "0",
		Ground: 0,
		Edits: [
			{
				Shape: ESdfShape.Sphere,
				Position: [ 0, 1.6, 0 ],
				Params: [ 2, 0, 0, 0 ],
				MaterialId: 1,
			},
			{
				Shape: ESdfShape.RoundBox,
				Op: ESdfOp.SmoothUnion,
				Position: [ 2.4, 0.8, 1.2 ],
				Rotation: [ 0, 0.38, 0, 0.92 ],
				Params: [ 1.2, 0.8, 1.2, 0.25 ],
				SmoothK: 0.8,
				MaterialId: 3,
			},
			// a layer of its own merging only with itself: a hard seam
			// where it meets the ground (the others melt into it)
			{
				Shape: ESdfShape.Torus,
				Op: ESdfOp.SmoothUnion,
				Position: [ -3.2, 0.5, 1.5 ],
				Params: [ 1.3, 0.45, 0, 0 ],
				SmoothK: 0.5,
				MaterialId: 4,
				Layer: 2,
				Mask: 2,
			},
			{
				Shape: ESdfShape.Capsule,
				Op: ESdfOp.Subtract,
				Position: [ 0, 1.4, 0 ],
				Rotation: [ 0.7071, 0, 0, 0.7071 ],
				Params: [ 3, 0.7, 0, 0 ],
				MaterialId: 5,
			},
		],
		Bake: CreateAabb( -8, -1.5, -8, 8, 5, 8 ),
		Volume: CreateAabb( -8, -1, -8, 8, 5, 8 ),
		Cubes: [
			[ 1.4, 2.4, 1.4, 1.2 ],
			[ -1.8, 3.2, -0.5, 0.9 ],
			[ 4, 0.4, -2.5, 1.4 ],
			[ 0, 1.4, 0, 0.8 ],
		],
		Tilted: true,
		Hole: {
			Shape: ESdfShape.Sphere,
			Op: ESdfOp.SmoothSubtract,
			Position: [ 0, 0, 3 ],
			Params: [ 0.9, 0, 0, 0 ],
			SmoothK: 0.3,
			MaterialId: 2,
		},
		Moving: params.get( "hole" ) !== "0",
		Focus: [ 0, 1, 0 ],
	},
	// the end-to-end depth check: a ball, a cube in front of it and a
	// larger one behind, seen along -Z
	depth: {
		Camera: [ Math.PI / 2, Math.PI / 2, 10, [ 0, 0, 0 ] ],
		Interactive: false,
		Sun: [ -0.4, -1, -0.5 ],
		Shadows: false,
		Ground: null,
		Edits: [
			{
				Shape: ESdfShape.Sphere,
				Params: [ 1, 0, 0, 0 ],
				MaterialId: 1,
			},
		],
		Bake: CreateAabb( -3, -3, -3, 3, 3, 3 ),
		Volume: CreateAabb( -2, -2, -2, 2, 2, 2 ),
		Cubes: [ [ 0, 0, 2.5, 0.5 ], [ 0, 0, -2.5, 3 ] ],
		Tilted: false,
		Hole: null,
		Moving: false,
		Focus: [ 0, 0, 0 ],
	},
	// the end-to-end light check, the sun straight above: a cube floating
	// over the SDF ground, an SDF ball floating over a cube, a dynamic hole
	light: {
		Camera: [ -Math.PI / 2, 0.75, 13, [ 0, 0.5, 0 ] ],
		Interactive: false,
		Sun: [ 0, -1, 0 ],
		Shadows: true,
		Ground: 0,
		Edits: [
			{
				Shape: ESdfShape.Sphere,
				Position: [ 0, 3.2, 0 ],
				Params: [ 0.6, 0, 0, 0 ],
				MaterialId: 1,
			},
		],
		Bake: CreateAabb( -6, -1.5, -6, 6, 5, 6 ),
		Volume: CreateAabb( -6, -1, -6, 6, 5, 6 ),
		Cubes: [ [ 0, 0.75, 0, 1.5 ], [ 3, 1.5, 0, 1 ] ],
		Tilted: false,
		Hole: {
			Shape: ESdfShape.Sphere,
			Op: ESdfOp.SmoothSubtract,
			Position: [ -3, 0.3, 0 ],
			Params: [ 1, 0, 0, 0 ],
			SmoothK: 0.2,
			MaterialId: 2,
		},
		Moving: false,
		Focus: [ 0, 1, 0 ],
	},
};

// grass over the ground, balls rolling over it and pressing it
Presets["grass"] = {
	Camera: [ -Math.PI / 2.3, 0.85, 11, [ 0, 0, 0 ] ],
	Interactive: true,
	Sun: [ -0.4, -1, -0.5 ],
	Shadows: true,
	Ground: 0,
	Edits: [
		// a mound the grass grows over, a rock (another material: none on it)
		{
			Shape: ESdfShape.Ellipsoid,
			Op: ESdfOp.SmoothUnion,
			Position: [ 2.5, -0.6, -1.5 ],
			Params: [ 2, 1, 1.5, 0 ],
			SmoothK: 0.6,
			MaterialId: 0,
		},
		{
			Shape: ESdfShape.RoundBox,
			Op: ESdfOp.SmoothUnion,
			Position: [ -2.5, 0.3, 2 ],
			Rotation: [ 0, 0.38, 0, 0.92 ],
			Params: [ 0.6, 0.5, 0.6, 0.2 ],
			SmoothK: 0.3,
			MaterialId: 7,
		},
	],
	Bake: CreateAabb( -7, -1.5, -7, 7, 3, 7 ),
	Volume: CreateAabb( -7, -1, -7, 7, 3, 7 ),
	Cubes: [],
	Tilted: false,
	Hole: {
		Shape: ESdfShape.Sphere,
		Op: ESdfOp.SmoothSubtract,
		Position: [ -4, 0.2, -3 ],
		Params: [ 0.8, 0, 0, 0 ],
		SmoothK: 0.2,
		MaterialId: 5,
	},
	Moving: false,
	Focus: [ 0, 0, 0 ],
	Grass: { Bounds: [ -6, -6, 6, 6 ], Density: 40, Height: 0.3, Recover: 3 },
	Balls: 4,
};
// a wall splats are thrown at: half merge with it, half stick with a seam
Presets["splats"] = {
	Camera: [ Math.PI * 0.85, 1.2, 10, [ 2, 1.5, 0 ] ],
	Interactive: true,
	Sun: [ -0.6, -1, 0.3 ],
	Shadows: true,
	Ground: 0,
	Edits: [
		{
			Shape: ESdfShape.RoundBox,
			Op: ESdfOp.SmoothUnion,
			Position: [ 4, 1.5, 0 ],
			Params: [ 0.4, 1.8, 3, 0.1 ],
			SmoothK: 0.3,
			MaterialId: 6,
		},
	],
	Bake: CreateAabb( -6, -1.5, -5, 6, 4.5, 5 ),
	Volume: CreateAabb( -6, -1, -5, 6, 4.5, 5 ),
	Cubes: [],
	Tilted: false,
	Hole: null,
	Moving: false,
	Focus: [ 3, 1.5, 0 ],
	SplatsFrom: [ -3, 1, 0 ],
};

// a land 256 m across - hills, towers - for the mesh tier's levels of
// detail: the chunks grow with the distance from the camera's target
Presets["lod"] = {
	Camera: [ -Math.PI / 2.4, 1.2, 40, [ 0, 0, 0 ] ],
	Interactive: true,
	Sun: [ -0.4, -1, -0.5 ],
	Ground: 0,
	Edits: Array.from( { length: 90 }, ( _, i ): FSdfEditInit => {
		// a fixed scatter: the same land every time
		const x = Math.sin( i * 12.9898 ) * 118;
		const z = Math.cos( i * 78.233 ) * 118;
		const r = 3 + ( ( i * 37 ) % 10 );

		return i % 9 === 0
			? {
				Shape: ESdfShape.RoundBox,
				Op: ESdfOp.SmoothUnion,
				Position: [ x, r * 0.6, z ],
				Params: [ 1.5, r * 0.6, 1.5, 0.3 ],
				SmoothK: 0.5,
				MaterialId: 7,
			}
			: {
				Shape: ESdfShape.Sphere,
				Op: ESdfOp.SmoothUnion,
				Position: [ x, -r * 0.55, z ],
				Params: [ r, 0, 0, 0 ],
				SmoothK: 1.5,
				MaterialId: i % 3 === 0 ? 3 : 0,
			};
	} ),
	// deep: a cell of the coarsest level (3.2 m) still sees the ground's
	// solid under it (a slab thinner than a cell vanishes from afar)
	Bake: CreateAabb( -128, -40, -128, 128, 14, 128 ),
	Volume: CreateAabb( -16, -1, -16, 16, 8, 16 ),
	Cubes: [],
	Tilted: false,
	Hole: null,
	Moving: false,
	Focus: [ 0, 0, 0 ],
	BakeSpacing: 0.25,
	Shadows: params.get( "shadows" ) !== "0",
	Levels: 5,
	Follow: true,
};

// "inside the Mandelbulb": the inverted Julia bulb, a cave 30 m across
// with spiral tunnels (?power=, ?scale= to vary it)
Presets["fractal"] = {
	Camera: [ -Math.PI / 2.6, 1.2, 12, [ 0, 0, 0 ] ],
	Interactive: true,
	Sun: [ -0.4, -1, -0.5 ],
	// a closed cave: the sun's shadow would leave it all dark (?shadows=1)
	Shadows: params.get( "shadows" ) === "1",
	Ground: null,
	Edits: [],
	Bake: CreateAabb( -1, -1, -1, 1, 1, 1 ),
	Volume: CreateAabb( -64, -64, -64, 64, 64, 64 ),
	Cubes: [],
	Tilted: false,
	Hole: null,
	Moving: false,
	Focus: [ 0, 0, 0 ],
	Levels: 5,
	Follow: true,
	// ?formula=Mandelbox: another preset of the formula editor's
	Base: ( () => {
		const preset = FormulaPresets.find(
			( it ) => it.Name === params.get( "formula" ),
		);

		const base = preset
			? { Kind: "Formula", Options: preset.Options } as const
			: InvertedMandelbrot( Number( params.get( "scale" ) ?? 20 ) );
		const ds = params.get( "ds" );

		// ?ds=1: the estimate less shrunk (FractalFrameOptions)
		return base.Kind === "Formula" && ds
			? {
				...base,
				Options: {
					...base.Options,
					Frame: {
						...base.Options.Frame,
						DistanceScale: Number( ds ),
					},
				},
			}
			: base;
	} )(),
};

// the same wall, shot with splats that take matter away: three holes
Presets["breach"] = { ...Presets["splats"]!, SplatsCarve: true };

// the showcase with 16 dynamic edits standing still (the stress scene's
// holes and blobs, frozen): a picture to compare renderer changes against
Presets["stress"] = {
	...Presets["showcase"]!,
	Hole: null,
	Moving: false,
	Still: Array.from( { length: 16 }, ( _, i ): FSdfDynamicInit => {
		const blob = i % 2 === 1;
		const angle = i * Math.PI * 2 / 16;
		const radius = 6 * ( 0.5 + ( i % 3 ) * 0.25 );

		return {
			Shape: ESdfShape.Sphere,
			Op: blob ? ESdfOp.SmoothUnion : ESdfOp.SmoothSubtract,
			Position: [
				Math.cos( angle ) * radius,
				0.3,
				Math.sin( angle ) * radius,
			],
			Params: [ blob ? 0.8 : 1.5, 0, 0, 0 ],
			SmoothK: 0.4,
			MaterialId: blob ? 6 : 2,
		};
	} ),
};

/** The scene the page asks for (?scene=, the showcase by default). */
export const preset = Presets[params.get( "scene" ) ?? "showcase"]
	?? Presets["showcase"]!;
