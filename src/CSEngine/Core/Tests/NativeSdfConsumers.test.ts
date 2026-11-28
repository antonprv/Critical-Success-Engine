// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSSdfService } from "../Source/Engine/Services/SdfService";
import { SdfWorm } from "../Source/Engine/Components/Sdf/SdfWorm";
import { SdfSplat } from "../Source/Engine/Components/Sdf/SdfSplat";
import { Projectile } from "../Source/Engine/Components/Physics/Projectile";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { FQuat } from "../Source/Engine/Math/Quat";
import { BlenderToLegacyVector } from "../Source/Engine/Math/WorldBasis";
import { ESdfOp } from "@cse/sdf";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { MakeEngine } from "./engine";

describe( "Native procedural SDF consumers", () => {
	for ( const version of [1,2] as const ) {
		it(
			`grows from version ${ version } pose in native XY with Z rise`,
			()=>{
				const t=MakeEngine(),
					sdf=new CSSdfService( null );sdf.Load( null );
				Object.assign( t.engine,{Sdf:sdf} );
				const source={
					id:"worm",
					name:"Worm",
					description:"",
					coordinateVersion:2 as const,
					entities:[
						Ent(
							"Worm",
							[
								Comp(
									SdfWorm,
									{
										Speed:2,
										Piece:.1,
										Turn:0,
										Rise:.4,
										Radius:.3,
										Pulse:0,
										MaxLength:1,
										Op:ESdfOp.SmoothSubtract,
										MaterialId:7,
										Layer:4,
										Mask:5,
									},
								),
							],
							{
								coordinateVersion:version,
								position:version===1?[2,5,-3]:[2,3,5],
							},
						),
					],
				};
				const before=JSON.stringify( source ),
					ready=ToRuntimeScene( source );
				expect( ToRuntimeScene( ready ) ).toEqual( ready );
				const e=t.world.Spawn( ready.entities[0]! ),
					worm=e.RequireComponent( SdfWorm );
				t.world.FlushLifecycle();worm.Update( .5 );
				const edit=sdf.Edits.Edits[0]!,
					height=5+Math.sin( .6 )*.4;
				expect( edit.Position[0] ).toBeCloseTo( 2.5,5 );
				expect( edit.Position[1] ).toBeCloseTo( ( 5+height )/2,5 );
				expect( edit.Position[2] ).toBeCloseTo( -3,5 );
				const axis=FQuat.FromTuple( edit.Rotation )
						.Rotate( FVec3.LegacyUp() ),
					half=edit.Params[0];
				expect( edit.Position[0]+axis.X*half ).toBeCloseTo( 3,5 );
				expect( edit.Position[1]+axis.Y*half ).toBeCloseTo( height,5 );
				expect( edit.Position[2]+axis.Z*half ).toBeCloseTo( -3,5 );
				expect( edit.Params.slice( 1,3 ) )
					.toEqual( [expect.closeTo( .3,5 ),expect.closeTo( .3,5 )] );
				expect( edit )
					.toMatchObject(
						{Op:ESdfOp.SmoothSubtract,MaterialId:7,Layer:4,Mask:5},
					);
				worm.Update( 10 );expect( worm.Length ).toBe( 1 );
				expect( worm.Pieces ).toBe( 1 );
				expect( JSON.stringify( source ) ).toBe( before );
			},
		);
	}
	for( const direction of [
		[0,0,0],
		[2,3,5],
		[0,0,-10],
		[0,0,10],
		[0,-10,0],
		[0,10,0],
	] ){
		it(
			"keeps a native flying splat aligned "
				+ `with ${ direction.join( "," ) }`,
			()=>{
				const t=MakeEngine(),
					sdf=new CSSdfService( null );sdf.Load( null );
				Object.assign( t.engine,{Sdf:sdf} );
				const e=t.world.Spawn(
					Ent(
						"Splat",
						[Comp( Projectile ),Comp( SdfSplat,{Radius:.3} )],
						{coordinateVersion:2,position:[2,3,5]},
					),
				);t.world.FlushLifecycle();
				const velocity=e.RequireComponent( Projectile ).Velocity;
				velocity.Set( direction[0]!,direction[1]!,direction[2]! );
				e.RequireComponent( SdfSplat ).Update();
				const wire=sdf.Dynamic.Edits[0]!;
				expect( wire.Position ).toEqual( [2,5,-3] );
				expect( wire.Params[0]*wire.Params[1]*wire.Params[2] )
					.toBeCloseTo( .3**3,5 );
				if( velocity.Length()>0 ){
					const expected=BlenderToLegacyVector(
							[
								velocity.X/velocity.Length(),
								velocity.Y/velocity.Length(),
								velocity.Z/velocity.Length(),
							],
						),
						axis=FQuat.FromTuple( wire.Rotation )
							.Rotate( FVec3.LegacyUp() )
							.ToTuple();
					axis.forEach(
						( v,i )=>expect( v )
							.toBeCloseTo( expected[i]!,5 ),
					);
				}
				else {
					expect( wire.Rotation ).toEqual( [0,0,0,1] );
				}
				expect( velocity.ToTuple() ).toEqual( direction );
				expect( e.Transform.Position.ToTuple() ).toEqual( [2,3,5] );
			},
		);
	}
	it(
		"leaves the impact and offset in the same place without changing hit "
			+ "vectors",
		()=>{
			const t=MakeEngine(),
				sdf=new CSSdfService( null );sdf.Load( null );
			Object.assign( t.engine,{Sdf:sdf} );
			const e=t.world.Spawn(
				Ent(
					"Splat",
					[
						Comp( Projectile ),
						Comp(
							SdfSplat,
							{Radius:.3,Carve:true,MaterialId:7,Layer:4,Mask:5},
						),
					],
				),
			);t.world.FlushLifecycle();
			const point=new FVec3( 7,11,13 ),
				normal=new FVec3( 0,1,0 ),
				splat=e.RequireComponent( SdfSplat );
			splat.OnProjectileHit( point,normal,undefined );
			expect( sdf.Edits.Edits[0] )
				.toMatchObject(
					{

						Op:ESdfOp.SmoothSubtract,
						MaterialId:7,
						Layer:4,
						Mask:5,
					},
				);
			expect( sdf.Edits.Edits[0]!.Position[2] ).toBeCloseTo( -10.775,5 );
			expect( sdf.Dynamic.Edits[0]!.Position[0] ).toBe( 7 );
			expect( sdf.Dynamic.Edits[0]!.Position[1] ).toBe( 13 );
			expect( sdf.Dynamic.Edits[0]!.Position[2] ).toBeCloseTo( -11.15,5 );
			expect( point.ToTuple() ).toEqual( [7,11,13] );
			expect( normal.ToTuple() ).toEqual( [0,1,0] );splat.OnDisable();
			expect( sdf.Dynamic.Count ).toBe( 0 );
			expect( sdf.Edits.Count ).toBe( 1 );
		},
	);
	it(
		"preserves the established wandering trajectory including area turns",
		() => {
			const t=MakeEngine(),
				sdf=new CSSdfService( null );sdf.Load( null );
			Object.assign( t.engine,{Sdf:sdf} );
			const e=t.world.Spawn(
				Ent(
					"Worm",
					[Comp( SdfWorm,{Speed:2,Piece:.2,Area:1,Rise:.4} )],
					{coordinateVersion:2,position:[2,3,5]},
				),
			);
			t.world.FlushLifecycle();
			for( let i=0;i<100;i++ ){
				e.RequireComponent( SdfWorm ).Update( .1 );
			}
			const edits=sdf.Edits.Edits;
			const golden={
				"count": 32,
				"pieces": 100,
				"samples": [
					{
						"index": 0,
						"position": [
							2.380953311920166,
							5.37283182144165,
							-5.967196941375732,
						],
						"rotation": [
							-0.20555199682712555,
							0,
							-0.7074697017669678,
							0.6761915683746338,
						],
						"params": [
							0.10036778450012207,
							0.2550882399082184,
							0.2455451488494873,
							0,
						],
					},
					{
						"index": 5,
						"position": [
							3.364691972732544,
							5.227022647857666,
							-5.950235843658447,
						],
						"rotation": [
							0.24098443984985352,
							0,
							-0.7339731454849243,
							0.6349881291389465,
						],
						"params": [
							0.10192802548408508,
							0.31769484281539917,
							0.35286182165145874,
							0,
						],
					},
					{
						"index": 15,
						"position": [
							4.507687091827393,
							4.776126384735107,
							-4.457747936248779,
						],
						"rotation": [
							0.771808922290802,
							0,
							-0.041375093162059784,
							0.6345070004463196,
						],
						"params": [
							0.10195315629243851,
							0.3557022511959076,
							0.32041135430336,
							0,
						],
					},
					{
						"index": 30,
						"position": [
							2.553149700164795,
							4.7288970947265625,
							-2.7057430744171143,
						],
						"rotation": [
							-0.05075773596763611,
							0,
							0.6408678889274597,
							0.7659712433815002,
						],
						"params": [
							0.10153858363628387,
							0.4492224156856537,
							0.43208715319633484,
							0,
						],
					},
				],
			};
			expect( edits.length ).toBe( golden.count );
			expect( e.RequireComponent( SdfWorm ).Pieces )
				.toBe( golden.pieces );
			for( const sample of golden.samples ){
				const edit=edits[sample.index]!;

				for( const field of ["Position","Rotation","Params"] as const ){
					const values=sample[field.toLowerCase() as "position"
						|"rotation"
						|"params"];
					edit[field].forEach(
						( v,i )=>expect( v ).toBeCloseTo( values[i]!,5 ),
					);
				}
			}
			expect( edits.length ).toBeGreaterThan( 10 );
		},
	);
} );
