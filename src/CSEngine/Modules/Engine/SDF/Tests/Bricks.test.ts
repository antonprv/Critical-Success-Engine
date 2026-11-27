// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
	BRICK_STORED,
	BRICK_VOLUME,
	BrickAtlas,
	EBrickClass,
	BrickIndex,
	BrickMap,
	BuildBrick,
	CELL_EMPTY,
	CELL_PENDING,
	CELL_SOLID,
	CELL_STALE,
	CellSlot,
	DecodeDistance,
	EditList,
	EncodeDistance,
	GroundPlane,
	CreateAabb,
	DenseSdfGrid,
	IsBrickCell,
	MapTexelBrick,
	MapTexelSolid,
	RANGE_SPACINGS,
	SdfField,
	ESdfOp,
	SdfProgram,
	ESdfShape,
	SdfVolume,
	type Aabb,
} from "../Source/Index";

const OverlapGridHash =
	"3ba92b3f80853030fe91c3475062554c01cc0e65485989230d23178500a63645";

it( "partitions z storage while retaining exact candidate programs", () => {
	const edits = new EditList();
	const field = new SdfField( edits, new GroundPlane( 0 ) );
	const bounds = CreateAabb( -8, -8, -8, 8, 8, 8 );
	const whole = new DenseSdfGrid( field, bounds, 32 );
	const slices: Array<[ number, number ]> = [
		[ 0, 7 ],
		[ 8, 19 ],
		[ 20, 31 ],
	];
	const parts = slices.map( ( pair ) => new DenseSdfGrid(
		field, bounds, 32, 8, undefined, pair,
	) );
	const same = (): void => {
		const joined = new Uint8Array( whole.Data.length );
		let offset = 0;

		for ( const part of parts ) {
			joined.set( part.Data, offset );
			offset += part.Data.length;
		}
		expect( joined ).toEqual( whole.Data );
	};

	same();
	for ( const z of [ -7, 7, 0 ] ) {
		for ( let i = 0; i < 3; i++ ) {
			edits.Add( {
				Shape: ESdfShape.Sphere, Position: [ i * 0.5, 0, z ],
				Params: [ 1, 0, 0, 0 ], MaterialId: i + 1,
			} );
		}
		const written = whole.Refresh();

		expect( parts.reduce( ( n, p ) => n + p.Refresh(), 0 ) )
			.toBe( written );
		same();
	}
	for ( const pair of [
		[ -1, 1 ],
		[ 0, 99 ],
		[ 2, 1 ],
		[ 0.5, 1 ],
		[ 0, 1.5 ],
	] ) {
		expect( () => new DenseSdfGrid(
			field, bounds, 32, 8, undefined, pair as [ number, number ],
		) ).toThrow( "slices are invalid" );
	}
	whole.Dispose();
	parts.forEach( ( p ) => p.Dispose() );
} );

it(
	"accepts an owned volume seed without sampling and validates its size",
	() => {
		const field = new SdfField( new EditList(), new GroundPlane( 0 ) );
		const bounds = CreateAabb( -2, -2, -2, 2, 2, 2 );
		const grid = new DenseSdfGrid( field, bounds, 8 );
		const sample = vi.spyOn( field, "Compile" );
		const seed = grid.Data.slice();
		const replica = new DenseSdfGrid( field, bounds, 8, 8, seed );

		expect( sample ).not.toHaveBeenCalled();
		expect( replica.Data ).toBe( seed );
		expect( replica.Refresh() ).toBe( 0 );
		expect( () => new DenseSdfGrid(
			field, bounds, 8, 8, new Uint8Array( 1 ),
		) ).toThrow( "wrong size" );
		grid.Dispose();
		replica.Dispose();
		sample.mockRestore();
	},
);

describe( "brick codec", () => {
	it( "encodes distances into a byte around 0.5", () => {
		const h = 0.1;

		expect( EncodeDistance( 0, h ) ).toBe( 128 );
		expect( EncodeDistance( 100, h ) ).toBe( 255 );
		expect( EncodeDistance( -100, h ) ).toBe( 0 );
		for ( let d = -0.25; d <= 0.25; d += 0.01 ) {
			const step = 2 * RANGE_SPACINGS * h / 255;

			expect(
				Math.abs( DecodeDistance( EncodeDistance( d, h ), h ) - d ),
			)
				.toBeLessThanOrEqual( step / 2 + 1e-12 );
		}
	} );

	it( "lays nodes -1..8 out x fastest", () => {
		expect( BrickIndex( -1, -1, -1 ) ).toBe( 0 );
		expect( BrickIndex( 0, 0, 0 ) )
			.toBe( 1 + BRICK_STORED + BRICK_STORED ** 2 );
		expect( BrickIndex( 8, 8, 8 ) ).toBe( BRICK_VOLUME - 1 );
	} );

	it( "tells of each node sampled, encoded for a unit", () => {
		const out = new Uint8Array( BRICK_VOLUME );
		const seen: number[] = [];

		BuildBrick(
			( x ) => x,
			0,
			0,
			0,
			0.1,
			out,
			( index ) => seen.push( index ),
			0.4,
		);
		expect( seen ).toHaveLength( BRICK_VOLUME );
		expect( seen[5] ).toBe( 5 );
		// node 8 along x: 0.8 away, within the wider unit's range (1.0)
		expect( DecodeDistance( out[BrickIndex( 8, 0, 0 )]!, 0.4 ) )
			.toBeCloseTo( 0.8, 1 );
	} );

	it( "tells empty, solid and surface bricks apart", () => {
		const out = new Uint8Array( BRICK_VOLUME );

		expect( BuildBrick( () => 5, 0, 0, 0, 0.1, out ) )
			.toBe( EBrickClass.Empty );
		expect( out.every( ( byte ) => byte === 255 ) ).toBe( true );
		expect( BuildBrick( () => -5, 0, 0, 0, 0.1, out ) )
			.toBe( EBrickClass.Solid );
		expect( BuildBrick( ( _x, y ) => y - 0.4, 0, 0, 0, 0.1, out ) )
			.toBe( EBrickClass.Surface );
		// node (0, 4, 0) sits on the plane
		expect( out[BrickIndex( 0, 4, 0 )] ).toBe( 128 );
	} );
} );

describe( "BrickAtlas", () => {
	it( "hands out slots until full and takes them back", () => {
		const atlas = new BrickAtlas( 20, 20, 15 );

		expect( atlas.Slots ).toEqual( [ 2, 2, 1 ] );
		expect( atlas.Capacity ).toBe( 4 );
		expect( [ 0, 1, 2, 3 ].map( () => atlas.Allocate() ) )
			.toEqual( [ 0, 1, 2, 3 ] );
		expect( atlas.Allocate() ).toBe( -1 );
		expect( atlas.Used ).toBe( 4 );
		atlas.Release( 2 );
		expect( atlas.Allocate() ).toBe( 2 );
		// copy-on-write: a retired slot is free only after the frame
		atlas.Retire( 1 );
		expect( atlas.Allocate() ).toBe( -1 );
		atlas.EndFrame();
		expect( atlas.Allocate() ).toBe( 1 );
	} );

	it( "stores the materials of a brick beside its distances", () => {
		const atlas = new BrickAtlas( 20, 10, 10, true );
		const brick = new Uint8Array( BRICK_VOLUME ).fill( 9 );
		const materials = new Uint8Array( BRICK_VOLUME * 4 ).fill( 4 );

		atlas.Write( 1, brick, materials );
		expect( atlas.Materials[10 * 4] ).toBe( 4 );
		expect( atlas.Materials[0] ).toBe( 0 );
		// without materials given: the distances alone
		atlas.Write( 0, brick );
		expect( atlas.Materials[0] ).toBe( 0 );
		expect( atlas.Data[0] ).toBe( 9 );
	} );

	it( "stores bricks at their slot", () => {
		const atlas = new BrickAtlas( 20, 20, 20 );
		const brick = Uint8Array.from(
			{ length: BRICK_VOLUME },
			( _, i ) => i % 251,
		);

		expect( atlas.SlotOrigin( 3 ) ).toEqual( [ 10, 10, 0 ] );
		expect( atlas.SlotOrigin( 5 ) ).toEqual( [ 10, 0, 10 ] );
		atlas.Write( 5, brick );
		expect( atlas.Read( 5 ) ).toEqual( brick );
		expect( atlas.Data[10 + 20 * 20 * 10] ).toBe( 0 );
		expect( atlas.TakeDirty() ).toEqual( [ 5 ] );
		expect( atlas.TakeDirty() ).toEqual( [] );
		// a released slot isn't uploaded
		atlas.Write( 6, brick );
		atlas.Release( 6 );
		expect( atlas.TakeDirty() ).toEqual( [] );
	} );
} );

describe( "BrickMap", () => {
	it( "addresses its window toroidally", () => {
		const map = new BrickMap( 4, 0.8 );

		expect( map.CellOf( -0.1, 0.8, 3.3 ) ).toEqual( [ -1, 1, 4 ] );
		expect( map.Contains( 0, 3, 0 ) ).toBe( true );
		expect( map.Contains( 0, 4, 0 ) ).toBe( false );
		expect( map.Index( -1, 0, 0 ) ).toBe( 3 );
		expect( map.Get( 9, 9, 9 ) ).toBe( CELL_PENDING );
		map.Set( 9, 9, 9, CELL_SOLID );
		map.Set( 1, 2, 3, CELL_EMPTY );
		expect( map.Get( 1, 2, 3 ) ).toBe( CELL_EMPTY );
	} );

	it( "moves its window, freeing the bricks that leave", () => {
		const map = new BrickMap( 4, 1 );

		map.Set( 0, 0, 0, 7 );
		map.Set( 3, 3, 3, ( 9 | CELL_STALE ) >>> 0 );

		const freed: number[] = [];
		const entered = map.MoveTo( 1, 0, 0, freed );

		expect( map.Origin ).toEqual( [ 1, 0, 0 ] );
		// the x = 4 slice came in where x = 0 was
		expect( entered ).toHaveLength( 16 );
		expect( entered.every( ( cell ) => cell[0] === 4 ) ).toBe( true );
		expect( freed ).toEqual( [ 7 ] );
		expect( map.Get( 4, 0, 0 ) ).toBe( CELL_PENDING );
		expect( map.Get( 3, 3, 3 ) ).toBe( ( 9 | CELL_STALE ) >>> 0 );
		expect( map.MoveTo( 1, 0, 0 ) ).toEqual( [] );
	} );

	it( "tells bricks from special cells", () => {
		expect( IsBrickCell( 5 ) ).toBe( true );
		expect( IsBrickCell( ( 5 | CELL_STALE ) >>> 0 ) ).toBe( true );
		expect( CellSlot( ( 5 | CELL_STALE ) >>> 0 ) ).toBe( 5 );
		expect( IsBrickCell( CELL_EMPTY ) ).toBe( false );
		expect( IsBrickCell( CELL_SOLID ) ).toBe( false );
		expect( IsBrickCell( CELL_PENDING ) ).toBe( false );
	} );
} );

describe( "SdfVolume", () => {
	function World(
		budget = 100000,
		atlas: [ number, number, number ] = [ 160, 160, 160 ],
	) {
		const list = new EditList();
		const ball = list.Add(
			{ Shape: ESdfShape.Sphere, Params: [ 1, 0, 0, 0 ] },
		);
		const field = new SdfField( list );
		const volume = new SdfVolume( field, {
			Spacing: 0.1,
			MapSize: 8,
			AtlasSize: atlas,
			Budget: budget,
		} );

		return { list, ball, field, volume };
	}

	it( "caches the field in bricks around the surface", () => {
		const { field, volume } = World();
		const stats = volume.Update();

		expect( stats.Remaining ).toBe( 0 );
		expect( stats.Starved ).toBe( false );
		expect( stats.Bricks ).toBeGreaterThan( 0 );
		expect( volume.Pending ).toBe( 0 );
		expect( volume.Range ).toBeCloseTo( 0.25, 12 );

		// near the surface the cache matches the field within quantization
		// and interpolation error
		for ( let i = 0; i < 200; i++ ) {
			const r = 0.9 + ( i % 20 ) * 0.01;
			const a = i * 0.7;
			const b = i * 0.3;
			const x = r * Math.cos( a ) * Math.cos( b );
			const y = r * Math.sin( b );
			const z = r * Math.sin( a ) * Math.cos( b );

			expect(
				Math.abs(
					volume.Sample( x, y, z ) - field.Distance( x, y, z ),
				),
			)
				.toBeLessThan( 0.01 );
		}

		// far away: empty; out of the window: unknown
		expect( volume.Sample( 2.9, 2.9, 2.9 ) ).toBe( volume.Range );
		expect( volume.Sample( 50, 0, 0 ) ).toBeNaN();
	} );

	it( "marks cells deep inside solid", () => {
		const { list, ball, volume } = World();

		list.Update( ball.Id, { Params: [ 2.5, 0, 0, 0 ] } );
		volume.Update();
		expect( volume.Map.Get( -1, -1, -1 ) ).toBe( CELL_SOLID );
		expect( volume.Sample( -0.4, -0.4, -0.4 ) ).toBe( -volume.Range );
	} );

	it( "rebuilds what an edit touches, nearest the eye first", () => {
		const { list, ball, volume } = World( 4 );

		volume.CenterOn( 0, 0, 0 );

		const first = volume.Update();

		expect( first.Generated ).toBe( 4 );
		expect( first.Remaining ).toBe( 8 ** 3 - 4 );
		// the cells around the eye went first
		const around = [ -1, 0 ].flatMap( ( x ) => [ -1, 0 ].flatMap(
			( y ) => [ -1, 0 ].map( ( z ) => volume.Map.Get( x, y, z ) ),
		) );

		expect( around.filter( ( cell ) => cell !== CELL_PENDING ) )
			.toHaveLength( 4 );

		while ( volume.Update().Remaining > 0 ) {
			volume.EndFrame();
		}

		const before = volume.Map.Get( 1, 0, 0 );

		expect( IsBrickCell( before ) ).toBe( true );
		list.Update( ball.Id, { Position: [ 0.3, 0, 0 ] } );
		volume.Budget = 0;

		const stalled = volume.Update();

		// marked stale, the old brick kept until rebuilt
		expect( stalled.Generated ).toBe( 0 );
		expect( stalled.Remaining ).toBeGreaterThan( 0 );
		expect( volume.Map.Get( 1, 0, 0 ) )
			.toBe( ( before | CELL_STALE ) >>> 0 );
		volume.Budget = 100000;
		volume.Update();
		expect( IsBrickCell( volume.Map.Get( 1, 0, 0 ) ) ).toBe( true );
		expect( volume.Map.Get( 1, 0, 0 ) & CELL_STALE ).toBe( 0 );
		// the old slot is free once the frame is drawn
		const used = volume.Atlas.Used;

		volume.EndFrame();
		expect( volume.Atlas.Used ).toBeLessThan( used );
	} );

	it( "reports a full atlas and keeps the rest queued", () => {
		const { volume } = World( 100000, [ 20, 10, 10 ] );
		const stats = volume.Update();

		expect( stats.Starved ).toBe( true );
		expect( stats.Bricks ).toBe( 2 );
		expect( stats.Remaining ).toBeGreaterThan( 0 );
	} );

	it( "follows the eye with hysteresis", () => {
		const { volume } = World();

		volume.Update();

		const origin = [ ...volume.Map.Origin ];

		volume.CenterOn( 0.9, 0, 0 );
		expect( volume.Map.Origin ).toEqual( origin );
		expect( volume.Pending ).toBe( 0 );
		volume.CenterOn( 2.5, 0, 0 );
		expect( volume.Map.Origin[0] ).toBe( origin[0]! + 3 );
		expect( volume.Pending ).toBe( 3 * 64 );

		// a far jump drops what was queued and is now outside
		volume.CenterOn( -100, 0, 0 );
		expect( volume.Pending ).toBe( 8 ** 3 );
		volume.EndFrame();
		expect( volume.Atlas.Used ).toBe( 0 );
	} );

	it( "has defaults", () => {
		const volume = new SdfVolume(
			new SdfField( new EditList() ),
			{ Spacing: 1 },
		);

		expect( volume.Map.Size ).toBe( 32 );
		expect( volume.Atlas.Capacity ).toBe( 4096 );
		expect( volume.Budget ).toBe( 256 );
		volume.CenterOn( 15, 0, 0 );
		expect( volume.Map.Origin[0] ).toBe( -16 );
		volume.CenterOn( 16, 0, 0 );
		expect( volume.Map.Origin[0] ).toBe( -14 );
	} );

	it( "keeps materials, a wider range and only its bounds when asked", () => {
		const list = new EditList();

		list.Add( {
			Shape: ESdfShape.Sphere,
			Params: [ 1, 0, 0, 0 ],
			MaterialId: 3,
		} );
		// a second ball the bounds leave out
		list.Add( {
			Shape: ESdfShape.Sphere,
			Position: [ 0, 2.4, 0 ],
			Params: [ 0.3, 0, 0, 0 ],
		} );

		const field = new SdfField( list );
		const volume = new SdfVolume( field, {
			Spacing: 0.1,
			MapSize: 8,
			Materials: true,
			RangeSpacings: 8,
			Bounds: CreateAabb( -2, -2, -2, 2, 1.5, 2 ),
		} );
		const version = volume.Version;

		volume.Update();
		expect( volume.Version ).toBeGreaterThan( version );
		expect( volume.Range ).toBeCloseTo( 0.8, 12 );
		expect( volume.Bounds ).not.toBeNull();
		// the wider range: still exact near the surface, and farther out
		expect( volume.Sample( 1.5, 0, 0 ) ).toBeCloseTo( 0.5, 1 );
		// out of the bounds: nothing, though the field has a ball there
		expect( volume.Map.Get( 0, 2, 0 ) ).toBe( CELL_EMPTY );
		expect( volume.Map.Get( 0, 3, 0 ) ).toBe( CELL_EMPTY );

		// every node of the ball's bricks keeps its material
		const atlas = volume.Atlas;
		const cell = volume.Map.Get( 1, 0, 0 );

		expect( IsBrickCell( cell ) ).toBe( true );
		expect( atlas.Materials ).toHaveLength( atlas.Data.length * 4 );

		const [ x, y, z ] = atlas.SlotOrigin( CellSlot( cell ) );
		const [ width, height ] = atlas.Size;

		expect( atlas.Materials[( x + ( y + z * height ) * width ) * 4] )
			.toBe( 3 );

		// without materials the atlas keeps none
		const plain = new SdfVolume( field, { Spacing: 0.1, MapSize: 4 } );

		plain.Update();
		expect( plain.Atlas.Materials ).toHaveLength( 0 );
		expect( plain.Bounds ).toBeNull();
	} );

	it( "lays its map out as texels: slots, solid, empty space", () => {
		const list = new EditList();

		list.Add( { Shape: ESdfShape.Sphere, Params: [ 2.5, 0, 0, 0 ] } );

		const volume = new SdfVolume( new SdfField( list ), {
			Spacing: 0.1,
			MapSize: 8,
			Budget: Infinity,
		} );
		const map = volume.Map;
		const texels = new Uint8Array( 8 * 8 * 8 * 4 );
		const At = ( cx: number, cy: number, cz: number ): number[] => {
			const at = map.Index( cx, cy, cz ) * 4;

			return [ ...texels.subarray( at, at + 4 ) ];
		};

		// nothing built yet: pending, not known to be empty
		volume.MapTexels( texels );
		expect( At( 0, 0, 0 )[3] ).toBe( 0 );
		volume.Update();
		volume.MapTexels( texels );

		// a brick: its slot in slots, x fastest
		const value = map.Get( 3, 0, 0 );
		const slot = CellSlot( value );
		const [ sx, sy ] = volume.Atlas.Slots;

		expect( IsBrickCell( value ) ).toBe( true );
		expect( At( 3, 0, 0 ) ).toEqual( [
			slot % sx,
			Math.floor( slot / sx ) % sy,
			Math.floor( slot / ( sx * sy ) ),
			MapTexelBrick,
		] );
		// deep inside: solid
		expect( At( 0, 0, 0 )[3] ).toBe( MapTexelSolid );

		// an empty cell: its distance in cells to the nearest that isn't,
		// or to the window's edge
		const empty: Array<[ number, number, number ]> = [];

		for ( let z = -4; z < 4; z++ ) {
			for ( let y = -4; y < 4; y++ ) {
				for ( let x = -4; x < 4; x++ ) {
					if ( map.Get( x, y, z ) === CELL_EMPTY ) {
						empty.push( [ x, y, z ] );
					}
				}
			}
		}
		expect( empty.length ).toBeGreaterThan( 0 );
		for ( const [ x, y, z ] of empty ) {
			let nearest = Math.min(
				x + 5,
				y + 5,
				z + 5,
				4 - x,
				4 - y,
				4 - z,
			);

			for ( let cz = -4; cz < 4; cz++ ) {
				for ( let cy = -4; cy < 4; cy++ ) {
					for ( let cx = -4; cx < 4; cx++ ) {
						if ( map.Get( cx, cy, cz ) !== CELL_EMPTY ) {
							nearest = Math.min( nearest, Math.max(
								Math.abs( cx - x ),
								Math.abs( cy - y ),
								Math.abs( cz - z ),
							) );
						}
					}
				}
			}
			expect( At( x, y, z ) ).toEqual( [ 0, 0, 0, nearest ] );
		}
	} );

	it( "stops following the edits when disposed", () => {
		const { list, field, volume } = World();

		field.Base = new GroundPlane( -0.5 );
		volume.Update();
		volume.Dispose();
		list.Add( { Shape: ESdfShape.Sphere, Position: [ 2, 2, 2 ] } );
		expect( volume.Update().Generated ).toBe( 0 );
	} );
} );

describe( "DenseSdfGrid", () => {
	it(
		"samples overlapping dirty texels once with the original last writer",
		() => {
			const edits = new EditList();
			const field = new SdfField( edits, new GroundPlane( 0 ) );
			const bounds = CreateAabb( -3, -3, -3, 3, 3, 3 );
			const grid = new DenseSdfGrid( field, bounds, 30, 1 );
			const watch = edits.Watch();
			let current: Aabb[] = [];

			vi.spyOn( edits, "Watch" ).mockReturnValue( {
				Take: () => current, Stop: () => undefined,
			} );
			const reference = new DenseSdfGrid( field, bounds, 30, 1 );

			for ( const [ x, y, z ] of [
				[ 0, 0, 0 ],
				[ 0.4, 0, 0 ],
				[ 0.8, 0, 0 ],
				[ -0.8, 0, 0 ],
				[ 0, 1.8, 0 ],
				[ 0, -1.8, 0 ],
				[ 0, 0, 1.8 ],
				[ 0, 0, -1.8 ],
				[ 2.6, 0.4, 0 ],
				[ -2.6, 0, 0 ],
			] ) {
				edits.Add( {
					Shape: ESdfShape.Sphere,
					Position: [ x!, y!, z! ],
					Params: [ 0.7, 0, 0, 0 ],
					Op: ESdfOp.SmoothUnion,
					SmoothK: 0.2,
					MaterialId: edits.Count + 1,
					Layer: edits.Count % 3,
				} );
			}
			const boxes = watch.Take();
			const distance = vi.spyOn( SdfProgram.prototype, "Distance" );
			const written = grid.Refresh();
			const visits = distance.mock.calls.map(
				( point ) => point.join( "," ),
			);

			expect( visits ).toHaveLength( written );
			expect( new Set( visits ).size ).toBe( written );
			distance.mockRestore();
			let repeated = 0;
			let first = reference.Resolution[2];
			let last = -1;

			for ( const box of boxes ) {
				current = [ box ];
				repeated += reference.Refresh();
				first = Math.min( first, reference.Written[0] );
				last = Math.max( last, reference.Written[1] );
			}
			expect( written ).toBeLessThan( repeated * 0.8 );
			expect( grid.Data ).toEqual( reference.Data );
			expect( grid.Written ).toEqual( [ first, last ] );
			expect( grid.Version ).toBe( 1 );
			grid.Dispose();
			reference.Dispose();
			watch.Stop();
		},
	);

	it(
		"clips huge and unbounded dirty coordinates before integer storage",
		() => {
			const edits = new EditList();
			const boxes = [ CreateAabb( 1e30, 0, 0, 2e30, 1, 1 ),
				CreateAabb( -2e30, 0, 0, -1e30, 1, 1 ),
				CreateAabb(
					-Infinity,
					-Infinity,
					-Infinity,
					Infinity,
					Infinity,
					Infinity,
				) ];

			vi.spyOn( edits, "Watch" ).mockReturnValue( {
				Take: () => boxes, Stop: () => undefined,
			} );
			const grid = new DenseSdfGrid( new SdfField( edits ),
				CreateAabb( -1, -1, -1, 1, 1, 1 ), 8, 1 );

			expect( grid.Refresh() ).toBe( 8 ** 3 );
			expect( grid.Written ).toEqual( [ 0, 7 ] );
			grid.Dispose();
		},
	);

	it(
		"samples repeated edit bounds once while keeping the final material",
		() => {
			const repeated = new EditList();
			const single = new EditList();
			const bounds = CreateAabb( -4, -2, -4, 4, 2, 4 );
			const grid = new DenseSdfGrid(
				new SdfField( repeated ),
				bounds,
				32,
				1,
			);
			const reference = new DenseSdfGrid(
				new SdfField( single ),
				bounds,
				32,
				1,
			);
			const init = {
				Shape: ESdfShape.Sphere,
				Params: [ 0.5, 0, 0, 0 ] as [ number, number, number, number ],
			};
			const edit = repeated.Add( init );

			repeated.Update( edit.Id, { MaterialId: 1 } );
			repeated.Update( edit.Id, { MaterialId: 2 } );
			single.Add( { ...init, MaterialId: 2 } );
			expect( grid.Refresh() ).toBe( reference.Refresh() );
			expect( grid.Data ).toEqual( reference.Data );
			expect( grid.Written ).toEqual( reference.Written );
			expect( grid.Version ).toBe( 1 );
			expect( grid.Refresh() ).toBe( 0 );
			grid.Dispose();
			reference.Dispose();
		},
	);

	it(
		"keeps distinct overlapping bounds when a changing edit repeats an "
			+ "earlier region",
		() => {
			const edits = new EditList();
			const field = new SdfField( edits );
			const bounds = CreateAabb( -3, -2, -3, 3, 2, 3 );
			const grid = new DenseSdfGrid( field, bounds, 24, 1 );
			const a = edits.Add(
				{
					Shape: ESdfShape.Sphere,
					Params: [ 0.5, 0, 0, 0 ],
					MaterialId: 1,
				},
			);

			edits.Add(
				{
					Shape: ESdfShape.Sphere,
					Position: [ 0.25, 0.5, 0 ],
					Params: [ 0.6, 0, 0, 0 ],
					MaterialId: 2,
				},
			);
			edits.Update( a.Id, { MaterialId: 3 } );
			edits.Update( a.Id, { Params: [ 0.75, 0, 0, 0 ] } );
			expect( grid.Refresh() ).toBeGreaterThan( 0 );
			// Preserve the previous incremental distance/material bytes,
			// including saturated texels outside the refreshed regions.
			expect( createHash( "sha256" ).update( grid.Data )
				.digest( "hex" ) )
				.toBe(
					OverlapGridHash,
				);
			grid.Dispose();
		},
	);

	it(
		"keeps the last sampling program when equal regions surround a "
			+ "distinct one",
		() => {
			const edits = new EditList();
			const field = new SdfField( edits );
			const grid = new DenseSdfGrid(
				field,
				CreateAabb( -4, -2, -4, 4, 2, 4 ),
				32,
				1,
			);
			const compile = vi.spyOn( field, "Compile" );
			const a = edits.Add(
				{
					Shape: ESdfShape.Sphere,
					Position: [ -2, 0, 0 ],
					Params: [ 0.25, 0, 0, 0 ],
				},
			);
			const b = edits.Add(
				{
					Shape: ESdfShape.Sphere,
					Position: [ 2, 0, 0 ],
					Params: [ 0.25, 0, 0, 0 ],
				},
			);

			edits.Update( a.Id, { MaterialId: 2 } );
			grid.Refresh();
			expect(
				compile.mock.calls.map(
					( [ candidates ] ) => candidates!.map(
						( edit ) => edit.Id,
					),
				),
			)
				.toEqual( [ [ b.Id ], [ a.Id ] ] );
			grid.Dispose();
		},
	);

	it( "bounds comparison work for large distinct change batches", () => {
		const edits = new EditList();
		let reads = 0;
		const boxes = Array.from( { length: 1024 }, ( _, index ) => new Proxy(
			CreateAabb( 100 + index, 100, 100, 101 + index, 101, 101 ),
			{ get: ( target, property ) => {
				if ( typeof property === "string"
					&& /^[0-5]$/.test( property ) ) {
					reads++;
				}
				return Reflect.get( target, property );
			} },
		) );
		const stop = vi.fn();

		vi.spyOn( edits, "Watch" )
			.mockReturnValue( { Take: () => boxes, Stop: stop } );
		const grid = new DenseSdfGrid(
			new SdfField( edits ),
			CreateAabb( -1, -1, -1, 1, 1, 1 ),
			8,
		);

		expect( grid.Refresh() ).toBe( 0 );
		expect( grid.Version ).toBe( 0 );
		expect( reads ).toBeLessThan( boxes.length * 128 );
		grid.Dispose();
		expect( stop ).toHaveBeenCalledOnce();
	} );

	it( "an edit outside its box writes nothing: no new version", () => {
		const list = new EditList();
		const grid = new DenseSdfGrid(
			new SdfField( list ),
			CreateAabb( -1, -1, -1, 1, 1, 1 ),
			8,
		);

		list.Add(
			{
				Shape: ESdfShape.Sphere,
				Position: [ 20, 0, 0 ],
				Params: [ 0.5, 0, 0, 0 ],
			},
		);
		expect( grid.Refresh() ).toBe( 0 );
		expect( grid.Version ).toBe( 0 );
		grid.Dispose();
	} );
} );
