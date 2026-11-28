// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSEntityPool } from "../Source/Engine/Core/EntityPool";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Component } from "../Source/Engine/Core/Component";
import { Shapes } from "../Source/Engine/Core/Shapes";
import { RigidBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { EPhysOpType } from "../Source/Workers/Common/CommonEnums";
import { MakeEngine } from "./engine";

function Close( actual: readonly number[], expected: readonly number[] ): void {
	actual.forEach(
		( value, i ) => expect( value ).toBeCloseTo( expected[i]!, 6 ),
	);
}

describe( "Native entity pool placement", () => {
	for ( const coordinateVersion of [1, 2] as const ) {
		it(
			`preserves version ${ coordinateVersion } builder rotation and `
				+ "independent component fields",
			() => {
				const t = MakeEngine();
				const rotation = coordinateVersion === 1
					? FQuat.FromLegacyYawPitch( .7, .3 )
					: FQuat.FromYawPitch( .7, .3 );
				const expected = FQuat.FromYawPitch( .7, .3 ).ToTuple();
				const source = Ent(
					"Body",
					[Comp( RigidBody, { Shape: Shapes.Box( 2, 3, 5 ) } )],
					{
						coordinateVersion,
						position: [90, 80, 70],
						rotation: rotation.ToTuple(),
					},
				);
				const before = JSON.stringify( source );
				const pool = new CSEntityPool(
					t.world,
					() => source,
					{ MaxSize: 1 },
				);
				const prepared: number[][] = [];
				const a = pool.Acquire(
					new FVec3( 2, 3, 5 ),
					e => prepared.push( e.Transform.Position.ToTuple() ),
				);
				Close( a.Transform.Rotation.ToTuple(), expected );
				expect( a.RequireComponent( RigidBody ).Shape )
					.toEqual( Shapes.Box( 2, 5, 3 ) );
				t.world.FlushLifecycle();
				pool.Release( a );
				const b = pool.Acquire(
					new FVec3( 7, 11, 13 ),
					e => prepared.push( e.Transform.Position.ToTuple() ),
				);
				expect( b ).toBe( a );
				Close( b.Transform.Rotation.ToTuple(), expected );
				const c = pool.Acquire( new FVec3( 17, 19, 23 ) );
				expect( c ).toBe( a );
				expect( c.Transform.Position.ToTuple() )
					.toEqual( [17, 19, 23] );
				expect( prepared ).toEqual( [[2, 3, 5], [7, 11, 13]] );
				expect(
					[pool.TotalCount, pool.ActiveCount, pool.AvailableCount],
				)
					.toEqual( [1, 1, 0] );
				expect( JSON.stringify( source ) ).toBe( before );
			},
		);
	}

	it(
		"converts legacy placement once on first creation and reuse without "
			+ "mutating inputs",
		() => {
			const t = MakeEngine();
			const pool = new CSEntityPool( t.world, () => Ent( "Old", [] ) );
			const point = new FVec3( 2, 3, 5 );
			const actor = pool.AcquireLegacy(
				point,
				e => expect( e.Transform.Position.ToTuple() )
					.toEqual( [2, -5, 3] ),
			);
			t.world.FlushLifecycle();pool.Release( actor );
			point.Set( 7, 11, 13 );
			expect( pool.AcquireLegacy( point ) ).toBe( actor );
			expect( actor.Transform.Position.ToTuple() )
				.toEqual( [7, -13, 11] );
			expect( point.ToTuple() ).toEqual( [7, 11, 13] );
		},
	);

	it(
		"teleports physics history and prepares native state before OnEnable "
			+ "recreates the body",
		() => {
			const t = MakeEngine();
			const observed: number[][] = [];
			class Observe extends Component {
				public override OnEnable(): void {
					observed.push(
						this.Transform.Position.ToTuple(),
					);
				}
			}
			const pool = new CSEntityPool(
				t.world,
				() => Ent( "Body", [Comp( RigidBody ), Comp( Observe )] ),
			);
			const actor = pool.Acquire( new FVec3( 2, 3, 5 ) );
			t.world.FlushLifecycle();t.Commands();
			actor.Transform.PushPhysicsPose(
				new FVec3( 20, 30, 50 ),
				FQuat.Identity(),
				1,
			);
			actor.Transform.PushPhysicsPose(
				new FVec3( 40, 60, 90 ),
				FQuat.Identity(),
				2,
			);
			pool.Release( actor );
			pool.Acquire(
				new FVec3( 7, 11, 13 ),
				e => e.RequireComponent( RigidBody ).Mass = 4,
			);
			const pose = new Float64Array( 7 );
			actor.Transform.WriteInterpolated( 1.5, pose, 0 );
			expect( Array.from( pose.slice( 0, 3 ) ) ).toEqual( [7, 11, 13] );
			expect( observed ).toEqual( [[7, 11, 13]] );
			expect(
				t.Commands().find( c => c.operation === EPhysOpType.SpawnBody ),
			)
				.toMatchObject(
					{ mass: 4, transform: [7, 13, -11, 0, 0, 0, 1] },
				);
		},
	);

	it(
		"rejects unsupported builder versions before allocating or tracking an "
			+ "entity",
		() => {
			const t = MakeEngine();
			const pool = new CSEntityPool(
				t.world,
				() => ( {
					...Ent( "Bad", [] ),
					coordinateVersion: 9,
				} as never ),
			);
			expect( () => pool.Acquire( new FVec3( 2, 3, 5 ) ) )
				.toThrow( "unsupported coordinate version" );
			expect( pool.TotalCount ).toBe( 0 );
			expect( t.world.Count ).toBe( 0 );
		},
	);
} );
