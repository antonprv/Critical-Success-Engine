// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ESdfOp, ESdfShape, ESdfDynamicFlags, type ToSdfWorker } from "@cse/sdf";
import { describe, expect, it } from "vitest";
import { CSSdfService } from "../Source/Engine/Services/SdfService";
import type {
	FSdfSceneSource,
} from "../Source/Engine/Scenes/SdfSceneCoordinates";

class FakePort {
	public readonly sent: ToSdfWorker[] = [];

	public onmessage: ( ( event: { data: unknown; } ) => void ) | null = null;

	public postMessage( message: ToSdfWorker ): void {
		this.sent.push( message );
	}

	public Receive( data: unknown ): void {
		this.onmessage?.( { data } );
	}
}

describe( "SdfService", () => {
	it( "adds and updates asymmetric edits in native axes", () => {
		const sdf = new CSSdfService( null );
		const id = sdf.AddNative( {
			Shape: ESdfShape.Box, Position: [2, -5, 3],
			Rotation: [.5, -.5, .5, .5], Params: [1, 2, 3, .25],
		} );

		expect( sdf.Edits.Get( id ) ).toMatchObject( {
			Position: [2, 3, 5], Rotation: [.5, .5, .5, .5],
			Params: [1, 3, 2, .25],
		} );
		const read = sdf.GetNative( id )!;

		expect( read.Position ).toEqual( [2, -5, 3] );
		expect( read.Rotation ).toEqual( [.5, -.5, .5, .5] );
		read.Params[1] = 90;
		read.Position[0] = 90;
		expect( sdf.UpdateNative( id, { Shape: ESdfShape.RoundCone } ) )
			.toBe( true );
		expect( sdf.Edits.Get( id )!.Params ).toEqual( [1, 2, 3, .25] );
		expect( sdf.UpdateNative( id, {
			Shape: ESdfShape.Ellipsoid, Params: [4, 5, 6, 0], Order: 8,
		} ) ).toBe( true );
		expect( sdf.Edits.Get( id ) ).toMatchObject( {
			Position: [2, 3, 5], Params: [4, 6, 5, 0], Order: 8,
		} );
		expect( sdf.Remove( id ) ).toBe( true );
		expect( sdf.GetNative( id ) ).toBeUndefined();
		expect( sdf.UpdateNative( id, {} ) ).toBe( false );
	} );

	it(
		"keeps dynamic snapshots detached and preserves sizes on shape changes",
		() => {
			const sdf = new CSSdfService( null );
			const id = sdf.AddDynamicNative( {
				Shape: ESdfShape.Box, Position: [2, -3, 4], Params: [1, 2, 3, 0],
				Flags: ESdfDynamicFlags.Physics,
			} );
			const snapshot = sdf.GetDynamicNative( id )!;

			snapshot.Params[1] = 99;
			expect( sdf.Dynamic.Get( id )!.Params ).toEqual( [1, 3, 2, 0] );
			expect(
				sdf.UpdateDynamicNative( id, { Shape: ESdfShape.RoundCone } ),
			)
				.toBe( true );
			expect( sdf.GetDynamicNative( id ) ).toMatchObject( {
				Position: [2, -3, 4], Params: [1, 2, 3, 0],
				Flags: ESdfDynamicFlags.Physics,
			} );
			sdf.RemoveDynamic( id );
			expect( sdf.GetDynamicNative( id ) ).toBeUndefined();
			expect( sdf.UpdateDynamicNative( id, {} ) ).toBe( false );
		},
	);

	it( "returns curve pieces in order at their Blender midpoints", () => {
		const sdf = new CSSdfService( null );
		const ids = sdf.AddCurveNative( {
			Points: [[1, 2, 3], [3, 4, 7], [5, -2, 9]], Radii: [.1, .2],
			Segments: 1,
		} );

		expect( ids.map( id => sdf.GetNative( id )!.Position ) )
			.toEqual( [[2, 3, 5], [4, 1, 8]] );
	} );

	it( "expires native edit IDs when the oldest edit folds", () => {
		const sdf = new CSSdfService( null );

		sdf.Load( { Base: { Url: "level.sdf" }, MaxEdits: 1 } );
		const id = sdf.AddNative( { Shape: ESdfShape.Sphere } );
		const next = sdf.AddNative( { Shape: ESdfShape.Box } );

		expect( sdf.GetNative( id ) ).toBeUndefined();
		expect( sdf.UpdateNative( id, { MaterialId: 4 } ) ).toBe( false );
		expect( sdf.UpdateNative( next, { Position: [1, 2, 3] } ) )
			.toBe( true );
		expect( sdf.GetNative( next )!.Position ).toEqual( [1, 2, 3] );
	} );

	it( "loads a Blender bake and streams around its authored start", () => {
		const port = new FakePort();
		const sdf = new CSSdfService( port as unknown as MessagePort );
		const source: FSdfSceneSource = {
			coordinateVersion: 2,
			Start: [2, -5, 3],
			VolumeBounds: [-2, -7, -3, 4, 6, 8],
			Grass: { Bounds: [-1, -4, 8, 3], OnMaterials: [2], Seed: 19 },
			StartOnSurface: { Height: 2 },
			Base: { Bake: {
				Bounds: [-1, -5, -2, 6, 7, 4],
				Spacing: 0.1,
				Ground: 0.25,
				Edits: [
					{
						Shape: ESdfShape.Box, Position: [1, -2, 3],
						Rotation: [0.5, -0.5, 0.5, 0.5], Params: [4, 5, 6, 0],
						MaterialId: 2,
					},
					{ Shape: ESdfShape.RoundCone, Params: [1, 2, 3, 0] },
				],
			} },
		};
		const before = structuredClone( source );

		sdf.Load( source );
		sdf.TickLoading();
		expect( port.sent[0] ).toEqual( {
			Type: "load", Epoch: 1, Scene: {
				Start: [2, 3, 5], VolumeBounds: [-2, -3, -6, 4, 8, 7],
				Grass: { Bounds: [-1, -3, 8, 4], OnMaterials: [2], Seed: 19 },
				StartOnSurface: { Height: 2 },
				Base: { Bake: {
					Bounds: [-1, -2, -7, 6, 4, 5],
					Spacing: 0.1,
					Ground: 0.25,
					Edits: [
						{
							Shape: ESdfShape.Box, Position: [1, 3, 2],
							Rotation: [0.5, 0.5, 0.5, 0.5],
							Params: [4, 6, 5, 0],
							MaterialId: 2,
						},
						{ Shape: ESdfShape.RoundCone, Params: [1, 2, 3, 0] },
					],
				} },
			},
		} );
		expect( port.sent[1] )
			.toMatchObject( { Type: "tick", Focus: [2, 3, 5] } );
		expect( source ).toEqual( before );
	} );

	it(
		"converts analytic centers on load and leaves local formula data "
			+ "intact",
		() => {
			const port = new FakePort();
			const sdf = new CSSdfService( port as unknown as MessagePort );
			const julia = [0.2, -0.3, 0.5] as const;
			const params = { offset: [2, 3, 4] };

			sdf.Load( { coordinateVersion: 2, Base: { Analytic: {
				Kind: "Mandelbulb",
				Options: { Center: [1, -2, 3], Julia: julia },
			} } } );
			sdf.Load( { coordinateVersion: 2, Base: { Analytic: {
				Kind: "Formula", Options: {
					Source: "formula", Frame: { Center: [-1, 3, 2] },
					Params: params,
				},
			} } } );
			expect( port.sent[0] ).toMatchObject( { Scene: { Base: { Analytic: {
				Options: { Center: [1, 3, 2], Julia: julia },
			} } } } );
			expect( port.sent[1] ).toMatchObject( { Scene: { Base: { Analytic: {
				Options: {
					Source: "formula",
					Frame: { Center: [-1, 2, -3] },
					Params: params,
				},
			} } } } );
			const implicitCenter = { Analytic: {
				Kind: "Mandelbulb" as const, Options: { Julia: julia },
			} };
			sdf.Load( { coordinateVersion: 2, Base: implicitCenter } );
			expect( port.sent[2] ).toMatchObject( {
				Scene: { Base: implicitCenter },
			} );
		},
	);

	it(
		"keeps baked asset URLs and accepts legacy coordinates by default",
		() => {
			const port = new FakePort();
			const sdf = new CSSdfService( port as unknown as MessagePort );
			const base = { Url: "level.sdf" };

			sdf.Load( { Base: base, Start: [1, 2, 3] } );
			sdf.Load( { Base: base, Start: [1, 2, 3], coordinateVersion: 2 } );
			expect( port.sent[0] )
				.toMatchObject( { Scene: { Base: base, Start: [1, 2, 3] } } );
			expect( port.sent[1] )
				.toMatchObject( { Scene: { Base: base, Start: [1, 3, -2] } } );
			expect( () => sdf.Load( {
				Base: base, coordinateVersion: 3 as 2,
			} ) ).toThrow( "Unsupported SDF scene coordinate version." );
			expect( port.sent ).toHaveLength( 2 );
		},
	);

	it( "selects installed state using the frame's raw physics time", () => {
		const sdf = new CSSdfService( null );

		sdf.Load( null );
		const body = sdf.AddDynamic( {
			Shape: ESdfShape.Sphere, Position: [ 20, 0, 0 ],
			Flags: ESdfDynamicFlags.Physics,
		} );
		const data = sdf.Dynamic.PackedPhysics();

		data[0] = 1;
		sdf.ApplyPhysicsState( 0, 5, null );
		sdf.ApplyPhysicsState( 10, 5, {
			Epoch: 1, Version: 1, Ids: new Uint32Array( [ body.Id ] ),
			Data: data,
		} );
		expect( sdf.TakeDynamic( 5 ) ).toHaveLength( 0 );
		expect( sdf.TakeDynamic( 5, 9 ) ).toBeNull();
		expect( sdf.TakeDynamic( 5, 10 )![0] ).toBe( 1 );
		expect( body.Position[0] ).toBe( 20 );
	} );

	it( "sends the scene, the edits and the focus to the SDF worker", () => {
		const port = new FakePort();
		const sdf = new CSSdfService( port as unknown as MessagePort );

		sdf.Load( { Base: { Url: "level.sdf" }, MaxEdits: 1 } );
		expect( port.sent[0] ).toMatchObject( { Type: "load", Epoch: 1 } );

		const hole = sdf.Add( { Shape: ESdfShape.Sphere, Op: ESdfOp.Subtract } );

		// at once: the id, and the edit to change
		expect( sdf.Edits.Get( hole.Id ) ).toBe( hole );
		expect( sdf.Update( hole.Id, { Position: [ 1, 2, 3 ] } ) ).toBe( true );
		sdf.Add( { Shape: ESdfShape.Box } );
		// one recent edit kept: the older folded
		expect( sdf.Edits.Count ).toBe( 1 );
		expect( sdf.Remove( hole.Id ) ).toBe( false );
		sdf.Tick( [ 4, -6, 5, 0, 0, 0, 1 ] );
		expect( port.sent[1] )
			.toMatchObject( { Type: "tick", Focus: [ 4, 5, 6 ] } );

		port.Receive( { Type: "loaded", Epoch: 1, Error: "HTTP 404" } );
		expect( sdf.Loaded ).toBe( false );
		expect( sdf.LoadError ).toBe( "HTTP 404" );
	} );

	it( "answers questions with what the SDF worker says", async () => {
		const port = new FakePort();
		const sdf = new CSSdfService( port as unknown as MessagePort );

		sdf.Load( null );
		port.Receive( { Type: "loaded", Epoch: 1, Error: null } );
		expect( sdf.Loaded ).toBe( true );

		const hit = sdf.Raycast( [ 0, 0, 5 ], [ 0, 0, -1 ] );
		const distance = sdf.Distance( [ 0, 0, 0 ] );
		const [ , ray, point ] = port.sent as Array<
			Extract<ToSdfWorker, { Type: "query"; }>
		>;

		expect( ray!.Query ).toEqual( {
			Kind: "raycast",
			Origin: [ 0, 5, 0 ],
			Dir: [ 0, -1, 0 ],
			TMax: 1000,
		} );
		port.Receive(
			{
				Type: "result",
				Id: point!.Id,
				Result: { Distance: 2, MaterialId: 1 },
			},
		);
		port.Receive( { Type: "result", Id: ray!.Id, Result: null } );
		expect( await hit ).toBeNull();
		expect( await distance ).toEqual( { Distance: 2, MaterialId: 1 } );
	} );

	it(
		"converts native query vectors and hits without changing caller or "
			+ "worker data",
		async () => {
			const port = new FakePort();
			const sdf = new CSSdfService( port as unknown as MessagePort );
			const origin: [number, number, number] = [1, -3, 7];
			const direction: [number, number, number] = [2, 4, -6];
			const hit = sdf.Raycast( origin, direction, 12 );
			const distance = sdf.Distance( origin );
			const [ray, point] = port.sent as Array<
				Extract<ToSdfWorker, { Type: "query"; }>
			>;

			expect( ray!.Query ).toEqual( {
				Kind: "raycast", Origin: [1, 7, 3], Dir: [2, -6, -4], TMax: 12,
			} );
			expect( point!.Query )
				.toEqual( { Kind: "distance", Point: [1, 7, 3] } );
			const result = Object.freeze( {
				T: 3.5, Position: Object.freeze( [8, 9, 10] ),
				Normal: Object.freeze( [0.2, 0.4, -0.6] ), MaterialId: 6,
			} );

			// Independent replies can arrive in reverse query order.
			port.Receive(
				{
					Type: "result",
					Id: point!.Id,
					Result: { Distance: -2, MaterialId: 3 },
				},
			);
			port.Receive( { Type: "result", Id: ray!.Id, Result: result } );
			expect( await hit ).toEqual( {
				T: 3.5, Position: [8, -10, 9], Normal: [0.2, 0.6, 0.4],
				MaterialId: 6,
			} );
			expect( await distance ).toEqual( { Distance: -2, MaterialId: 3 } );
			expect( origin ).toEqual( [1, -3, 7] );
			expect( direction ).toEqual( [2, 4, -6] );
			expect( result.Position ).toEqual( [8, 9, 10] );
			expect( result.Normal ).toEqual( [0.2, 0.4, -0.6] );
		},
	);

	it(
		"retains explicit legacy queries for version-1 descriptor callers",
		async () => {
			const port = new FakePort();
			const sdf = new CSSdfService( port as unknown as MessagePort );
			const hit = sdf.RaycastLegacy( [1, 2, 3], [0, -2, 0], 8 );
			const distance = sdf.DistanceLegacy( [4, 5, 6] );
			const [ray, point] = port.sent as Array<
				Extract<ToSdfWorker, { Type: "query"; }>
			>;

			expect( ray!.Query ).toEqual( {
				Kind: "raycast", Origin: [1, 2, 3], Dir: [0, -2, 0], TMax: 8,
			} );
			expect( point!.Query )
				.toEqual( { Kind: "distance", Point: [4, 5, 6] } );
			const result = {
				T: 2,
				Position: [1, -2, 3],
				Normal: [0, 1, 0],
				MaterialId: 4,
			};

			port.Receive( { Type: "result", Id: ray!.Id, Result: result } );
			port.Receive( { Type: "result", Id: point!.Id, Result: null } );
			expect( await hit ).toBe( result );
			expect( await distance ).toBeNull();
		},
	);

	it( "meshes ahead of the camera as far as the scene says", () => {
		const port = new FakePort();
		const sdf = new CSSdfService( port as unknown as MessagePort );

		sdf.Load( { Base: { Url: "a.sdf" }, FocusAhead: 10 } );
		// turned 90 degrees to the left: looking along -X
		sdf.Tick( [ 1, -3, 2, 0, 0, Math.SQRT1_2, Math.SQRT1_2 ] );

		const focus = ( port.sent[1] as { Focus: number[]; } ).Focus;

		expect( focus[0] ).toBeCloseTo( -9, 9 );
		expect( focus[1] ).toBeCloseTo( 2, 9 );
		expect( focus[2] ).toBeCloseTo( 3, 9 );
	} );

	it( "streams the same pitched focus for native and legacy cameras", () => {
		const port = new FakePort();
		const sdf = new CSSdfService( port as unknown as MessagePort );

		sdf.Load( { Base: { Url: "a.sdf" }, FocusAhead: 10 } );
		sdf.Tick( [1, -3, 2, 0.5, 0.5, 0.5, 0.5] );
		sdf.Tick( [1, 2, 3, 0.5, 0.5, -0.5, 0.5], "legacy" );
		for ( const tick of port.sent.slice( 1 ) ) {
			expect( tick ).toMatchObject( { Type: "tick", Focus: [1, 12, 3] } );
		}
	} );

	it( "keeps the dynamic edits for the renderer, not the SDF worker", () => {
		const port = new FakePort();
		const sdf = new CSSdfService( port as unknown as MessagePort );

		sdf.Load( { Base: { Url: "level.sdf" } } );
		expect( sdf.TakeDynamic() ).toBeNull();

		const hole = sdf.AddDynamic( {
			Shape: ESdfShape.Box,
			Op: ESdfOp.SmoothSubtract,
			Params: [1, 2, 3, 0],
		} );

		expect( sdf.UpdateDynamic( hole.Id, { Position: [ 1, 2, 3 ] } ) )
			.toBe( true );
		expect( sdf.Edits.Count ).toBe( 0 );
		const packed = sdf.TakeDynamic()!;
		expect( Array.from( packed.slice( 0, 4 ) ) ).toEqual( [1, -3, 2, 1] );
		expect( packed[4] ).toBeCloseTo( Math.SQRT1_2 );
		expect( packed[7] ).toBeCloseTo( Math.SQRT1_2 );
		expect( Array.from( packed.slice( 8, 12 ) ) ).toEqual( [1, 2, 3, 0] );
		expect( sdf.TakeDynamic() ).toBeNull();
		expect( sdf.RemoveDynamic( hole.Id ) ).toBe( true );
		expect( sdf.RemoveDynamic( hole.Id ) ).toBe( false );
		expect( sdf.TakeDynamic() ).toHaveLength( 0 );
	} );

	it( "sticks splats as edits of the world", () => {
		const sdf = new CSSdfService( null );

		sdf.Load( null );

		const splat = sdf.Splat( { Position: [ 0, 1, 0 ], Radius: 0.3 } );

		expect( splat.Shape ).toBe( ESdfShape.Ellipsoid );
		expect( sdf.Edits.Get( splat.Id ) ).toBe( splat );
	} );

	it( "answers null without an SDF worker", async () => {
		const sdf = new CSSdfService( null );

		sdf.Load( null );
		sdf.Add( { Shape: ESdfShape.Sphere } );
		sdf.Tick( [ 0, 0, 0, 0, 0, 0, 1 ] );
		expect( sdf.Raycast( [0, 0, 2], [0, 0, -1] ).IsCompleted ).toBe( true );
		expect( await sdf.Raycast( [ 0, 0, 0 ], [ 1, 0, 0 ], 5 ) ).toBeNull();
		expect( await sdf.Distance( [ 0, 0, 0 ] ) ).toBeNull();
	} );
} );
