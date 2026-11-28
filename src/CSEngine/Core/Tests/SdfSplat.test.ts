// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Answer } from "./SentCommands";
import { ESdfOp, ESdfShape } from "@cse/sdf";
import { describe, expect, it } from "vitest";
import { Projectile } from "../Source/Engine/Components/Physics/Projectile";
import { SdfSplat } from "../Source/Engine/Components/Sdf/SdfSplat";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { CSSdfService } from "../Source/Engine/Services/SdfService";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import type { FromSdfWorker, ToSdfWorker } from "@cse/sdf";
import { EPhysOpType } from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import { MakeEngine } from "./engine";

const settle = async (): Promise<void> => {
	await Promise.resolve();
	await Promise.resolve();
};

/** A splat flying from the origin, with an SDF service of its own. */
function Thrown( port: MessagePort | null = null ) {
	const t = MakeEngine();
	const sdf = new CSSdfService( port );

	sdf.Load( null );
	Object.assign( t.engine, { Sdf: sdf } );

	const entity = t.world.Spawn( Ent( "Splat", [
		Comp( Projectile, { Radius: 0.1 } ),
		Comp( SdfSplat, { Radius: 0.3, MaterialId: 2, Layer: 2, Mask: 2 } ),
	], { coordinateVersion: 1, position: [ 0, 1, 0 ] } ) );

	t.world.FlushLifecycle();
	return { t, sdf, entity, splat: entity.GetComponent( SdfSplat )! };
}

describe( "SdfSplat", () => {
	it( "records a hit even when its temporary visual has already gone", () => {
		const { sdf, splat } = Thrown();

		splat.OnDisable();
		splat.OnProjectileHit( new FVec3( 0, 1, 1 ),
			new FVec3( 0, -1, 0 ), undefined );
		expect( sdf.Dynamic.Count ).toBe( 0 );
		expect( sdf.Edits.Count ).toBe( 1 );
	} );
	it( "keeps a detached impact visual when its pooled projectile flies again",
		() => {
			const sent: ToSdfWorker[] = [];
			const port = {
				onmessage: null as ( ( e: { data: FromSdfWorker; } ) => void )
					| null,
				postMessage: ( m: ToSdfWorker ) => sent.push( m ),
			};
			const { sdf, splat } = Thrown( port as unknown as MessagePort );

			sdf.Load( { Base: { Url: "world.sdf" } } );
			splat.OnDisable();
			splat.OnEnable();
			splat.OnProjectileHit( new FVec3( 0, 1, 1 ),
				new FVec3( 0, -1, 0 ), undefined );
			splat.OnDisable();
			splat.OnDestroy();
			expect( sdf.Dynamic.Count ).toBe( 1 );
			sdf.Tick( [ 0, 0, 0, 0, 0, 0, 1 ] );
			const tick = sent.at( -1 ) as Extract<
				ToSdfWorker,
				{ Type: "tick"; }
			>;
			const token = tick.Impacts![0]!.Token;

			splat.OnEnable();
			expect( sdf.Dynamic.Count ).toBe( 2 );
			port.onmessage!(
				{ data: { Type: "impact", Epoch: 2, Token: token } },
			);
			expect( sdf.Dynamic.Count ).toBe( 1 );
			splat.Update();
			splat.OnDisable();
			expect( sdf.Dynamic.Count ).toBe( 0 );
		} );
	it( "flies as a blob of the world, stretched along its flight", () => {
		const { t, sdf, entity } = Thrown();
		const blob = sdf.Dynamic.Edits[0]!;

		// one dynamic edit, on its layer, merging with what its mask has
		expect( sdf.Dynamic.Count ).toBe( 1 );
		expect( blob ).toMatchObject( {
			Shape: ESdfShape.Ellipsoid,
			Op: ESdfOp.SmoothUnion,
			Position: [ 0, 1, 0 ],
			MaterialId: 2,
			Layer: 2,
			Mask: 2,
		} );

		// at rest: round, upright
		t.Frame();
		expect( sdf.Dynamic.Edits[0]!.Params[1] ).toBeCloseTo( 0.3, 6 );
		expect( sdf.Dynamic.Edits[0]!.Rotation ).toEqual( [ 0, 0, 0, 1 ] );

		// flying along native +Y (legacy -Z) at 10 m/s: longer that way, thinner across
		entity.GetComponent( Projectile )!.Velocity.Set( 0, 10, 0 );
		entity.LegacyTransform.Position.Set( 0, 1, -2 );
		t.Frame();

		const [ across, along ] = sdf.Dynamic.Edits[0]!.Params;

		expect( along ).toBeCloseTo( 0.3 * 1.3, 6 );
		expect( across! * across! * along! ).toBeCloseTo( 0.3 ** 3, 6 );
		expect( sdf.Dynamic.Edits[0]!.Position ).toEqual( [ 0, 1, -2 ] );
		expect( sdf.Dynamic.Edits[0]!.Rotation[3] )
			.toBeCloseTo( Math.SQRT1_2, 6 );
	} );

	it( "sticks where it hits and stops being a blob", async () => {
		const { t, sdf, entity } = Thrown();

		entity.GetComponent( Projectile )!.Velocity.Set( 0, 10, 0 );
		t.Step();
		physicsSweep( t )
			.forEach( ( query ) => t.physics.HandleMessage( Answer( {
				queryId: query.queryId,
				result: {
					hit: true,
					position: [ 0, 1, -0.9 ],
					point: [ 0, 1, -1 ],
					normal: [ 0, 0, 1 ],
					hitEntityId: 0,
				} as never,
			} ) ) );
		await settle();
		t.world.FlushDestroyed();

		// an edit flattened against the wall, on its layer
		expect( sdf.Edits.Count ).toBe( 1 );
		expect( sdf.Edits.Edits[0] ).toMatchObject( {
			Shape: ESdfShape.Ellipsoid,
			MaterialId: 2,
			Layer: 2,
			Mask: 2,
		} );
		// a carving one would have left a crater
		expect( sdf.Edits.Edits[0]!.Op ).toBe( ESdfOp.SmoothUnion );
		// the projectile gone, and its blob with it
		expect( entity.IsDestroyed ).toBe( true );
		expect( sdf.Dynamic.Count ).toBe( 0 );
	} );

	it(
		"hides while switched off (back in a pool) and flies again after",
		() => {
			const { t, sdf, entity, splat } = Thrown();

			// switched on while already flying: still one blob
			splat.OnEnable();
			expect( sdf.Dynamic.Count ).toBe( 1 );
			entity.Active = false;
			expect( sdf.Dynamic.Count ).toBe( 0 );
			// nothing to move meanwhile
			splat.Update();
			expect( sdf.Dynamic.Count ).toBe( 0 );
			entity.Active = true;
			t.world.FlushLifecycle();
			expect( sdf.Dynamic.Count ).toBe( 1 );
			entity.Destroy();
			t.world.FlushDestroyed();
			expect( sdf.Dynamic.Count ).toBe( 0 );
			// gone already: nothing more to take away
			splat.OnDestroy();
			expect( sdf.Dynamic.Count ).toBe( 0 );
		},
	);
} );

function physicsSweep( t: ReturnType<typeof MakeEngine> ) {
	return t.Commands().filter(
		( c ): c is Extract<
			FPhysicsCommand,
			{ operation: EPhysOpType.Query; }
		> => (
			c.operation === EPhysOpType.Query
		),
	);
}

describe( "SdfSplat carving", () => {
	it( "takes matter away where it hits", async () => {
		const { t, sdf, entity } = Thrown();

		entity.GetComponent( SdfSplat )!.Carve = true;
		entity.GetComponent( Projectile )!.Velocity.Set( 0, 10, 0 );
		t.Step();
		physicsSweep( t )
			.forEach( ( query ) => t.physics.HandleMessage( Answer( {
				queryId: query.queryId,
				result: {
					hit: true,
					position: [ 0, 1, -0.9 ],
					point: [ 0, 1, -1 ],
					normal: [ 0, 0, 1 ],
					hitEntityId: 0,
				} as never,
			} ) ) );
		await settle();
		expect( sdf.Edits.Edits[0]!.Op ).toBe( ESdfOp.SmoothSubtract );
	} );
} );
