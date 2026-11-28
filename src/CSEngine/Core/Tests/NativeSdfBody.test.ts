// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { ESdfShape } from "@cse/sdf";
import { SdfBody } from "../Source/Engine/Components/Sdf/SdfBody";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { ToRuntimeScene } from "../Source/Engine/Scenes/SceneCoordinates";
import { CSSdfService } from "../Source/Engine/Services/SdfService";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { MakeEngine } from "./engine";

describe( "Native SdfBody", () => {
	for ( const shape of [
		ESdfShape.Sphere,
		ESdfShape.Box,
		ESdfShape.RoundBox,
		ESdfShape.Capsule,
		ESdfShape.Torus,
		ESdfShape.Cylinder,
		ESdfShape.Ellipsoid,
		ESdfShape.RoundCone,
	] ) {
		for ( const coordinateVersion of [1,2] as const ) {
			it(
				`adapts shape ${ shape } version ${ coordinateVersion } `
					+ "without changing "
           + "source",
				() => {
					const t=MakeEngine(),
						sdf=new CSSdfService( null );
					Object.assign( t.engine,{Sdf:sdf} );sdf.Load( null );
					const props={
						Shape:shape,
						Params:[2,3,5,.2] as [number,number,number,number],
					};
					const source={
						id:"s",
						name:"S",
						description:"",
						coordinateVersion:2 as const,
						entities:[
							Ent(
								"Body",
								[Comp( SdfBody,props,{coordinateVersion} )],
								{
									position:[7,11,13],
									rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2],
								},
							),
						],
					};
					const before=JSON.stringify( source ),
						ready=ToRuntimeScene( source );
					expect( ToRuntimeScene( ready ) ).toEqual( ready );
					const e=t.world.Spawn( ready.entities[0]! ),
						body=e.RequireComponent( SdfBody );
					const axes=shape===ESdfShape.Box
        ||shape===ESdfShape.RoundBox
        ||shape===ESdfShape.Ellipsoid;
					expect( body.Params )
						.toEqual(
							coordinateVersion===1&&axes?[2,5,3,.2]:[2,3,5,.2],
						);
					t.world.FlushLifecycle();
					const wire=sdf.Dynamic.Edits[0]!;
					expect( wire.Position ).toEqual( [7,13,-11] );
					expect( wire.Rotation )
						.toEqual( [0,Math.SQRT1_2,0,Math.SQRT1_2] );
					expect( wire.Params )
						.toEqual(
							coordinateVersion===2&&axes?[2,5,3,.2]:[2,3,5,.2],
						);
					expect( wire.Params ).not.toBe( body.Params );
					e.Transform.Position.Set( 17,19,23 );
					e.Transform.Rotation.CopyFrom(
						FQuat.FromAxisAngle( FVec3.Up(),Math.PI/3 ),
					);
					body.Update();
					expect( sdf.Dynamic.Edits[0]!.Position )
						.toEqual( [17,23,-19] );
					expect( sdf.Dynamic.Edits[0]!.Rotation[1] )
						.toBeCloseTo( .5,6 );
					e.Active=false;expect( sdf.Dynamic.Count ).toBe( 0 );
					body.Params=[29,31,37,.4];e.Active=true;
					t.world.FlushLifecycle();
					body.OnEnable();
					expect( sdf.Dynamic.Count ).toBe( 1 );
					expect( sdf.Dynamic.Edits[0]!.Params )
						.toEqual( axes?[29,37,31,.4]:[29,31,37,.4] );
					e.Destroy();t.world.FlushDestroyed();
					expect( sdf.Dynamic.Count ).toBe( 0 );
					expect( JSON.stringify( source ) ).toBe( before );
				},
			);
		}
	}
	it( "uses native defaults and converts omitted default shape extents",()=>{
		expect( SdfBody.ToNativeSceneProps( {Params:[2,3,5,.2]} ) )
			.toEqual( {Params:[2,5,3,.2]} );
		expect( SdfBody.ToNativeSceneProps( {MaterialId:7} ) )
			.toEqual( {MaterialId:7} );
		const t=MakeEngine(),
			e=t.world.Spawn( Ent( "Body",[Comp( SdfBody )] ) );
		expect( e.RequireComponent( SdfBody ).Params )
			.toEqual( [.5,.5,.5,.08] );
	} );
} );
