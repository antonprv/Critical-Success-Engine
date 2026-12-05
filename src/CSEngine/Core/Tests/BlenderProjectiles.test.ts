// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Component } from "../Source/Engine/Core/Component";
import { Projectile } from "../Source/Engine/Components/Physics/Projectile";
import { SdfSplat } from "../Source/Engine/Components/Sdf/SdfSplat";
import { RigidBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import {
	BulletHit,
} from "../../../Templates/FirstPerson/Source/Scripts/Shooter";
import { Shapes } from "../Source/Engine/Core/Shapes";
import { CSSdfService } from "../Source/Engine/Services/SdfService";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import type { FVec3Tuple } from "../Source/Engine/Math/Vec3";
import { EPhysOpType } from "../Source/Workers/Common/CommonEnums";
import { Answer } from "./SentCommands";
import { MakeEngine } from "./engine";

const axes: readonly { native: FVec3Tuple; wire: FVec3Tuple; }[] = [
	{ native: [1, 0, 0], wire: [1, 0, 0] },
	{ native: [-1, 0, 0], wire: [-1, 0, 0] },
	{ native: [0, 1, 0], wire: [0, 0, -1] },
	{ native: [0, -1, 0], wire: [0, 0, 1] },
	{ native: [0, 0, 1], wire: [0, 1, 0] },
	{ native: [0, 0, -1], wire: [0, -1, 0] },
];

class Recorder extends Component {
	public Point: FVec3Tuple | null = null;

	public Normal: FVec3Tuple | null = null;

	public OnProjectileHit( point: FVec3, normal: FVec3 ): void {
		this.Point = point.ToTuple();
		this.Normal = normal.ToTuple();
	}
}

describe( "Blender projectile consumers", () => {
	it(
		"sweeps and returns native hit vectors on every signed axis",
		async () => {
			for ( const axis of axes ) {
				const t = MakeEngine();
				const entity = t.world.Spawn( Ent( "Shot", [
					Comp( Projectile, { DestroyOnHit: false } ),
					Comp( Recorder ),
				], { coordinateVersion: 1, position: [2, 5, 3] } ) );
				t.world.FlushLifecycle();
				const projectile = entity.RequireComponent( Projectile );

				projectile.Velocity.Set( ...axis.native ).MulInPlace( 10 );
				t.Commands();
				t.Step();
				const query = t.Commands()
					.find( c => c.operation === EPhysOpType.Query )!;

				expect( entity.Transform.Position.ToTuple() )
					.toEqual( [2, -3, 5] );
				expect( query.query ).toMatchObject( {
					position: [2, 5, 3], velocity: axis.wire.map( v => v * 10 ),
				} );
				t.physics.HandleMessage(
					Answer( { queryId: query.queryId, result: {
						hit: true, position: [7, 13, -11], point: [17, 23, -19],
						normal: axis.wire,
					} } ),
				);
				await Promise.resolve();
				await Promise.resolve();
				expect( entity.Transform.Position.ToTuple() )
					.toEqual( [7, 11, 13] );
				expect( entity.RequireComponent( Recorder ).Point )
					.toEqual( [17, 19, 23] );
				expect( entity.RequireComponent( Recorder ).Normal )
					.toEqual( axis.native );
				const pose = t.Commands()
					.find( c => c.operation === EPhysOpType.SetPose )!;

				expect( pose.transform.slice( 0, 3 ) ).toEqual( [7, 13, -11] );
			}
		},
	);

	it( "applies native hit impulses at the native world contact point", () => {
		for ( const axis of axes ) {
			const t = MakeEngine();
			const crate = t.world.Spawn( Ent( "Crate", [
				Comp( RigidBody, { Shape: Shapes.Box( 1, 1, 1 ) } ),
			], { coordinateVersion: 1, position: [2, 5, -3] } ) );
			const shot = t.world.Spawn( Ent( "Shot", [
				Comp( Projectile ), Comp( BulletHit, { PushStrength: 10 } ),
			] ) );
			t.world.FlushLifecycle();
			shot.RequireComponent( Projectile ).Velocity.Set( ...axis.native );
			t.Commands();
			shot.RequireComponent( BulletHit ).OnProjectileHit(
				new FVec3( 17, 19, 23 ), FVec3.Up(), crate,
			);
			const impulse = t.Commands().find(
				c => c.operation === EPhysOpType.ApplyImpulse,
			)!;

			expect( impulse ).toMatchObject( {
				impulse: axis.wire.map( v => v * 10 ), offset: [15, 18, -16],
			} );
		}
	} );

	it(
		"converts SDF elongation and impacts without changing native callbacks",
		() => {
			for ( const axis of axes ) {
				const t = MakeEngine();
				const sdf = new CSSdfService( null );
				Object.assign( t.engine, { Sdf: sdf } );
				const entity = t.world.Spawn( Ent( "Splat", [
					Comp( Projectile ), Comp( SdfSplat ),
				] ) );
				t.world.FlushLifecycle();
				entity.RequireComponent( Projectile ).Velocity
					.Set( ...axis.native ).MulInPlace( 10 );
				const splat = entity.RequireComponent( SdfSplat );

				splat.Update();
				const flying = sdf.Dynamic.Edits[0]!;
				const direction = FQuat.FromTuple( flying.Rotation )
					.Rotate( FVec3.LegacyUp() );

				for ( const [i, value] of direction.ToTuple().entries() ) {
					expect( value ).toBeCloseTo( axis.wire[i]!, 5 );
				}
				const point = new FVec3( 17, 19, 23 );
				const normal = FVec3.FromTuple( axis.native );
				const expected = new CSSdfService( null );

				expected.Splat( {
					Position: [17, 23, -19], Normal: axis.wire,
					Radius: splat.Radius, Flatness: splat.Flatness,
					MaterialId: splat.MaterialId, Layer: splat.Layer,
					Mask: splat.Mask,
					Carve: splat.Carve,
				} );
				splat.OnProjectileHit( point, normal, undefined );
				expect( point.ToTuple() ).toEqual( [17, 19, 23] );
				expect( normal.ToTuple() ).toEqual( axis.native );
				expect( sdf.Edits.Edits ).toEqual( expected.Edits.Edits );
			}
		},
	);
} );
