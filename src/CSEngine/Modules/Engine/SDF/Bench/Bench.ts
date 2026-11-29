// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// `pnpm bench`: the CPU costs the frame budget is planned with (sdf-design.md
// 13, S6-05's SDF scene): one brick, one mesh chunk, a moving hole re-sampled
// in the dense grid, a raycast, the edits reaching a region out of 1000.
// Each case warms up, then runs for about a second; the median of the
// rounds is printed (lower is better). Bundled by Vite and run in Node, as
// the game runs it: under a test runner every call into another module is
// several times slower.

/** Times `run` and prints its median per call. */
function bench(
	name: string,
	run: () => void,
	options: { iterations?: number; } = {},
): void {
	const rounds: number[] = [];

	{
		const budget = performance.now() + 1000;

		run();
		while ( rounds.length < ( options.iterations ?? 5 )
			|| ( performance.now() < budget && rounds.length < 1000 ) ) {
			const start = performance.now();

			run();
			rounds.push( performance.now() - start );
		}
		rounds.sort( ( a, b ) => a - b );
		console.log(
			`${ name.padEnd( 52 ) } `
				+ `${ rounds[rounds.length >> 1]!.toFixed( 3 ) } ms`
				+ `  (${ rounds.length } runs)`,
		);
	}
}

/** Prints a group's title. */
function describe( title: string, body: () => void ): void {
	console.log( `\n${ title }` );
	body();
}

import {
	BRICK_VOLUME,
	BuildBrick,
	CreateAabb,
	CreateBaseLayer,
	CSSdfFormulaBase,
	InvertedMandelbrotFormula,
	InvertedMandelbulb,
	CSDenseSdfGrid,
	CSSdfEditList,
	ExtractChunk,
	CSSdfGroundPlane,
	Overlaps,
	CSSdfField,
	CSSdfBakedLayer,
	ESdfOp,
	ESdfShape,
	CSSdfVolume,
	CSSdfWorld,
	SplatEdit,
	SphereAabb,
	type FSdfEdit,
} from "../Source/Index";

describe( "baked edit folding", () => {
	const edits = new CSSdfEditList();

	edits.Add( { Shape: ESdfShape.Box, Position: [ 0, 1.6, -6 ],
		Params: [ 3, 1.6, 0.4, 0 ], MaterialId: 3 } );
	const saved = CSSdfBakedLayer.Bake(
		new CSSdfField( edits, new CSSdfGroundPlane( 0 ) ),
		{ Bounds: CreateAabb( -16, -2, -16, 16, 6, 16 ), Spacing: 0.12 },
	).Serialize();

	for ( const carve of [ false, true ] ) {
		bench(
			`${ carve ? "carve" : "splat" }: restore base, 40 edits, 32 folds`,
			() => {
				const world = new CSSdfWorld( CSSdfBakedLayer.Deserialize( saved ),
					{ MaxEdits: 8 } );

				for ( let i = 0; i < 40; i++ ) {
					world.Add( SplatEdit( {
						Position: [ Math.sin( i * 1.7 ) * 1.8,
							0.6 + ( i % 6 ) * 0.3, -5.6 ],
						Normal: [ 0, 0, 1 ], Radius: 0.3,
						MaterialId: i % 7, Layer: i % 3,
						Mask: i % 2 ? 65535 : 2, Carve: carve,
					} ) );
				}
			} );
	}
} );

/** The demo's showcase: ground, ball, round box, torus, tunnel, hole. */
function Showcase(): { field: CSSdfField; hole: FSdfEdit; } {
	const edits = new CSSdfEditList();
	const field = new CSSdfField( edits, new CSSdfGroundPlane( 0 ) );

	edits.Add(
		{
			Shape: ESdfShape.Sphere,
			Position: [ 0, 1.6, 0 ],
			Params: [ 2, 0, 0, 0 ],
		},
	);
	edits.Add( {
		Shape: ESdfShape.RoundBox,
		Op: ESdfOp.SmoothUnion,
		Position: [ 2.4, 0.8, 1.2 ],
		Params: [ 1.2, 0.8, 1.2, 0.25 ],
		SmoothK: 0.8,
	} );
	edits.Add( {
		Shape: ESdfShape.Torus,
		Op: ESdfOp.SmoothUnion,
		Position: [ -3.2, 0.5, 1.5 ],
		Params: [ 1.3, 0.45, 0, 0 ],
		SmoothK: 0.5,
	} );
	edits.Add( {
		Shape: ESdfShape.Capsule,
		Op: ESdfOp.Subtract,
		Position: [ 0, 1.4, 0 ],
		Rotation: [ 0.7071, 0, 0, 0.7071 ],
		Params: [ 3, 0.7, 0, 0 ],
	} );

	const hole = edits.Add( {
		Shape: ESdfShape.Sphere,
		Op: ESdfOp.SmoothSubtract,
		Position: [ 0, 0, 3 ],
		Params: [ 0.9, 0, 0, 0 ],
		SmoothK: 0.3,
	} );

	return { field, hole };
}

describe( "bricks", () => {
	const { field } = Showcase();
	const out = new Uint8Array( BRICK_VOLUME );
	const program = field.Compile(
		field.Edits.Candidates( CreateAabb( -1, 0, 1, 1, 1, 2 ) ),
	);

	bench( "one surface brick (10^3 samples)", () => {
		BuildBrick(
			( x, y, z ) => program.Distance( x, y, z ),
			-0.4,
			0,
			1.6,
			0.1,
			out,
		);
	} );

	bench( "a 16^3-cell window around the showcase (h = 0.1)", () => {
		const volume = new CSSdfVolume( field, {
			Spacing: 0.1,
			MapSize: 16,
			Budget: 1e9,
		} );

		volume.CenterOn( 0, 1, 0, true );
		volume.Update();
		volume.Dispose();
	}, { iterations: 3 } );
} );

describe( "mesh tier", () => {
	const { field } = Showcase();
	const program = field.Compile(
		field.Edits.Candidates( CreateAabb( -3, -1, -3, 1, 3, 1 ) ),
	);
	const Distance = ( x: number, y: number, z: number ): number => (
		program.Distance( x, y, z )
	);

	bench( "one chunk, 20^3 cells of 0.2 m, with AO", () => {
		ExtractChunk(
			Distance,
			{ Origin: [ -2, -0.5, -2 ], CellSize: 0.2, Cells: 20 },
		);
	} );

	bench( "one chunk, 20^3 cells of 0.2 m, no AO", () => {
		ExtractChunk( Distance, {
			Origin: [ -2, -0.5, -2 ],
			CellSize: 0.2,
			Cells: 20,
			Ao: false,
		} );
	} );

	bench( "the same, every node sampled (no skipping)", () => {
		ExtractChunk( Distance, {
			Origin: [ -2, -0.5, -2 ],
			CellSize: 0.2,
			Cells: 20,
			Ao: false,
			SkipEmpty: false,
		} );
	} );

	// a chunk of open ground: the surface a slice of it
	bench( "a chunk of ground, no AO", () => {
		ExtractChunk( Distance, {
			Origin: [ 4, -2, 4 ],
			CellSize: 0.2,
			Cells: 20,
			Ao: false,
		} );
	} );

	bench( "the same, every node sampled (no skipping)", () => {
		ExtractChunk( Distance, {
			Origin: [ 4, -2, 4 ],
			CellSize: 0.2,
			Cells: 20,
			Ao: false,
			SkipEmpty: false,
		} );
	} );
} );

describe( "mesh tier, a dug world", () => {
	// 300 holes over 20 x 20 m: a 4 m chunk has a dozen or so in reach
	const edits = new CSSdfEditList();
	const field = new CSSdfField( edits, new CSSdfGroundPlane( 0 ) );
	let seed = 1;
	const Random = (): number => {
		seed = ( seed * 16807 ) % 2147483647;
		return seed / 2147483647;
	};

	for ( let i = 0; i < 300; i++ ) {
		edits.Add( {
			Shape: ESdfShape.Sphere,
			Op: ESdfOp.SmoothSubtract,
			Position: [ Random() * 20 - 10, 0, Random() * 20 - 10 ],
			Params: [ 0.3 + Random() * 0.6, 0, 0, 0 ],
			SmoothK: 0.2,
		} );
	}

	const box = CreateAabb( -2.4, -2.4, -2.4, 2.4, 2.4, 2.4 );
	const list = edits.Candidates( box );
	const program = field.Compile( list );
	const Distance = ( x: number, y: number, z: number ): number => (
		program.Distance( x, y, z )
	);
	const options = {
		Origin: [ -2, -2, -2 ] as [ number, number, number ],
		CellSize: 0.2,
		Cells: 20,
		Ao: false,
	};

	bench( `one chunk, ${ list.length } edits in reach, no AO`, () => {
		ExtractChunk( Distance, options );
	} );

	bench( "the same, each block its own edits", () => {
		ExtractChunk( Distance, {
			...options,
			Region: ( min, max ) => {
				const block = CreateAabb( ...min, ...max );
				const part = field.Compile( list.filter(
					( edit ) => Overlaps( edits.Reach( edit ), block ),
				) );

				return ( x, y, z ) => part.Distance( x, y, z );
			},
		} );
	} );
} );

describe( "mesh tier, inside the Mandelbulb", () => {
	const field = new CSSdfField(
		new CSSdfEditList(),
		CreateBaseLayer( InvertedMandelbulb( 20 ) ),
	);
	const program = field.Compile();

	// a chunk of the cave's wall, as the finest level meshes it
	program.Detail = 0.25;
	bench( "one chunk, 16^3 cells of 0.25 m, no AO", () => {
		ExtractChunk( ( x, y, z ) => program.Distance( x, y, z ), {
			Origin: [ 27, -2, -2 ],
			CellSize: 0.25,
			Cells: 16,
			Ao: false,
		} );
	} );

	const formula = new CSSdfField(
		new CSSdfEditList(),
		new CSSdfFormulaBase( InvertedMandelbrotFormula( 20 ) ),
	).Compile();

	formula.Detail = 0.25;
	bench( "the same from its formula (compiled JavaScript)", () => {
		ExtractChunk( ( x, y, z ) => formula.Distance( x, y, z ), {
			Origin: [ 27, -2, -2 ],
			CellSize: 0.25,
			Cells: 16,
			Ao: false,
		} );
	} );

	bench( "the same, all the detail (no cut by cell)", () => {
		program.Detail = 0;
		ExtractChunk( ( x, y, z ) => program.Distance( x, y, z ), {
			Origin: [ 27, -2, -2 ],
			CellSize: 0.25,
			Cells: 16,
			Ao: false,
		} );
		program.Detail = 0.25;
	} );
} );

describe( "dense grid (M0)", () => {
	const { field, hole } = Showcase();
	const grid = new CSDenseSdfGrid(
		field,
		CreateAabb( -8, -1, -8, 8, 5, 8 ),
		160,
	);
	let time = 0;

	bench( "re-sample after the hole moves (160x60x160)", () => {
		time += 0.016;
		field.Edits.Update( hole.Id, {
			Position: [ Math.sin( time ) * 3.5, 0.2, Math.cos( time ) * 3.5 ],
		} );
		grid.Refresh();
	} );
	bench( "re-sample eight overlapping hole moves in one batch", () => {
		for ( let i = 0; i < 8; i++ ) {
			time += 0.002;
			field.Edits.Update( hole.Id, {
				Position: [
					Math.sin( time ) * 3.5,
					0.2,
					Math.cos( time ) * 3.5,
				],
			} );
		}
		grid.Refresh();
	} );
} );

describe( "gameplay queries", () => {
	const { field } = Showcase();
	const many = new CSSdfEditList();

	for ( let i = 0; i < 1000; i++ ) {
		many.Add( {
			Shape: ESdfShape.Sphere,
			Position: [
				( i % 10 ) * 4,
				( ( i / 10 ) % 10 | 0 ) * 4,
				( i / 100 | 0 ) * 4,
			],
		} );
	}

	bench( "a raycast through the showcase", () => {
		field.Raycast( [ -10, 1.6, 0.3 ], [ 1, 0, 0 ], 30 );
	} );

	bench( "the edits reaching a 2 m box, out of 1000 (BVH)", () => {
		many.Candidates( SphereAabb( 18, 18, 18, 1 ) );
	} );
} );
