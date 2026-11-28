// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { MakeEngine, StepMessage } from "./engine";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import {
	KinematicBody,
} from "../Source/Engine/Components/Physics/PhysicsBodies";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { PlatformMover } from "../Source/Engine/Gameplay/Scripts";
import { Door } from "../Source/Engine/Gameplay/Recipes";

describe( "kinematic collision/render alignment", () => {
	for ( const kind of ["platform", "door"] ) {
		it( `keeps ${ kind } targets out of completed pose history`, () => {
			const t = MakeEngine();

			t.world.Spawn( Ent( "Player", [] ) );
			const entity = t.world.Spawn( Ent( "Mover", [
				kind === "platform" ? Comp( PlatformMover ) : Comp( Door ),
				Comp( KinematicBody ),
			] ) );

			t.world.FlushLifecycle();
			for ( const step of [10, 11] ) {
				t.time.PhysicsStepCount = step;
				t.physics.HandleMessage( StepMessage( [{
					id: entity.Id, pos: [0, ( step - 10 ) * 0.25, 0],
				}] ) );
				t.world.RunPhysicsSync();
				t.world.RunPhysicsUpdate( 0.25 );
			}
			const pose = new Float64Array( 7 );

			entity.LegacyTransform.WriteInterpolated( 10.5, pose, 0 );
			expect( pose[1] ).toBeCloseTo( 0.125 );
			expect( entity.LegacyTransform.Position.Y ).toBeGreaterThan( 0.25 );
		} );
	}

	for ( const at of [10.5, 11] ) {
		it(
			`draws completed step ${ at } without changing the script target`,
			() => {
				const t = MakeEngine();
				const entity = t.world.Spawn(
					Ent( "Paddle", [Comp( KinematicBody )] ),
				);

				t.world.FlushLifecycle();
				const body = entity.GetComponent( KinematicBody )!;

				for ( const step of [10, 11] ) {
					t.time.PhysicsStepCount = step;
					t.physics.HandleMessage( StepMessage( [{
						id: entity.Id, pos: [( step - 10 ) * 2, 0, 0],
						quat: FQuat.FromAxisAngle(
							FVec3.LegacyUp(), ( step - 10 ) * 0.2,
						).ToTuple(),
					}] ) );
					body.OnPhysicsSync();
					entity.LegacyTransform.Position.Set( 20, 0, 0 );
					entity.LegacyTransform.Rotation.CopyFrom(
						FQuat.FromAxisAngle( FVec3.LegacyUp(), 1 ),
					);
					body.OnPhysicsUpdate();
				}
				const pose = new Float64Array( 7 );

				entity.LegacyTransform.WriteInterpolated( at, pose, 0 );
				expect( pose[0] ).toBeCloseTo( ( at - 10 ) * 2 );
				expect( pose[4] ).toBeCloseTo( Math.sin( ( at - 10 ) * 0.1 ) );
				expect( entity.LegacyTransform.Position.X ).toBe( 20 );
				expect( entity.LegacyTransform.Rotation.Y )
					.toBeCloseTo( Math.sin( 0.5 ) );
			},
		);
	}

	it( "keeps the last completed pose when the body has been removed", () => {
		const t = MakeEngine();
		const entity = t.world.Spawn( Ent( "Lift", [Comp( KinematicBody )] ) );

		t.world.FlushLifecycle();
		const body = entity.GetComponent( KinematicBody )!;

		t.time.PhysicsStepCount = 1;
		t.physics.HandleMessage(
			StepMessage( [{id: entity.Id, pos: [2, 0, 0]}] ),
		);
		body.OnPhysicsSync();
		t.physics.RemoveBody( entity.Id );
		entity.LegacyTransform.Position.X = 20;
		body.OnPhysicsSync();
		const pose = new Float64Array( 7 );

		entity.LegacyTransform.WriteInterpolated( 2, pose, 0 );
		expect( pose[0] ).toBe( 2 );
		expect( entity.LegacyTransform.Position.X ).toBe( 20 );
	} );
} );
