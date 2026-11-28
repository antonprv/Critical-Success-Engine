import { describe, expect, it } from "vitest";
import { Transform } from "../Source/Engine/Core/Transform";
import { CSTransformStore } from "../Source/Engine/Core/TransformStore";
import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { WriteBlenderPose } from "../Source/Engine/Math/WorldBasis";
import { Component } from "../Source/Engine/Core/Component";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { MakeEngine } from "./engine";
import { Meshes } from "../Source/Engine/Core/Shapes";

function Read( transform: Transform, at: number ): number[] {
	const out = new Float64Array( 9 ).fill( 99 );

	transform.WriteInterpolated( at, out, 1 );
	expect( out[0] ).toBe( 99 );
	expect( out[8] ).toBe( 99 );
	return [...out.subarray( 1, 8 )];
}

function Close( actual: readonly number[], expected: readonly number[] ): void {
	expect( actual.length ).toBe( expected.length );
	actual.forEach( ( value, index ) => {
		expect( value ).toBeCloseTo( expected[index]!, 6 );
	} );
}

describe( "Blender Transform", () => {
	it(
		"shares one slot, previous pose and interpolation state between cached "
			+ "basis views",
		() => {
			const store = new CSTransformStore();
			const native = new Transform( store );
			const legacy = native.InBasis( "legacy" );

			expect( store.Used ).toBe( 1 );
			expect( legacy.InBasis( "blender" ) ).toBe( native );
			expect( native.InBasis( "legacy" ) ).toBe( legacy );
			legacy.PushPhysicsPose( new FVec3( 2, 3, -4 ), FQuat.Identity(), 1 );
			native.PushPhysicsPose( new FVec3( 6, 8, 7 ), FQuat.Identity(), 2 );
			Close( native.PreviousPosition.ToTuple(), [2, 4, 3] );
			Close( legacy.PreviousPosition.ToTuple(), [2, 3, -4] );
			Close( Read( native, 1.5 ), [4, 6, 5, 0, 0, 0, 1] );
			Close( Read( legacy, 1.5 ), [4, 5, -6, 0, 0, 0, 1] );
			expect( native.IsPhysicsDriven ).toBe( true );
			expect( store.History.Capacity ).toBe( 1 );
			legacy.IsPhysicsDriven = false;
			expect( native.IsPhysicsDriven ).toBe( false );
			legacy.IsPhysicsDriven = true;
			legacy.DrawScriptRotation = true;
			native.Rotation.CopyFrom( FQuat.FromYawPitch( 0.4, 0.2 ) );
			Close( Read( native, 1.5 ).slice( 3 ), native.Rotation.ToTuple() );
			Close( Read( legacy, 1.5 ).slice( 3 ), legacy.Rotation.ToTuple() );
		},
	);

	it(
		"keeps basis views linked after release and isolates a reused slot",
		() => {
			const store = new CSTransformStore();
			const native = new Transform( store );
			const legacy = native.InBasis( "legacy" );

			legacy.PushPhysicsPose( new FVec3( 1, 2, -3 ), FQuat.Identity(), 1 );
			const slot = native.Slot;

			legacy.Release();
			native.Release();
			expect( native.Slot ).toBe( -1 );
			expect( legacy.Slot ).toBe( -1 );
			const next = new Transform( store );

			expect( next.Slot ).toBe( slot );
			next.Teleport( new FVec3( 100, 200, 300 ) );
			native.Teleport( new FVec3( 4, 6, 5 ) );
			Close( legacy.Position.ToTuple(), [4, 5, -6] );
			Close( Read( legacy, 1 ), [4, 5, -6, 0, 0, 0, 1] );
			legacy.Position.Z = -9;
			Close( native.Position.ToTuple(), [4, 9, 5] );
			Close( next.Position.ToTuple(), [100, 200, 300] );
		},
	);

	it(
		"can create a second basis view after a standalone or dense pose was "
			+ "released",
		() => {
			for ( const store of [null, new CSTransformStore()] ) {
				const native = new Transform( store );

				native.Teleport( new FVec3( 4, 6, 5 ) );
				native.Release();
				const legacy = native.InBasis( "legacy" );

				Close( legacy.Position.ToTuple(), [4, 5, -6] );
				legacy.Position.Y = 8;
				Close( native.Position.ToTuple(), [4, 6, 8] );
			}
		},
	);

	it(
		"exposes native Entity and Component transforms while keeping old "
			+ "scenes and rendering aligned",
		() => {
			class NativeMove extends Component {
				public override Awake(): void {
					this.Transform.Position.AddInPlace( FVec3.Forward() );
				}
			}
			const engine = MakeEngine();
			const entity = engine.world.Spawn( Ent( "Native", [
				Comp( NativeMove ),
				Comp( MeshRenderer, { Mesh: Meshes.Box( 1, 1, 1 ) } ),
			], { coordinateVersion: 1, position: [1, 2, 3] } ) );

			expect( entity.Transform.Basis ).toBe( "blender" );
			Close( entity.Transform.Position.ToTuple(), [1, -3, 2] );
			engine.world.FlushLifecycle();
			Close( entity.Transform.Position.ToTuple(), [1, -2, 2] );
			Close( entity.LegacyTransform.Position.ToTuple(), [1, 2, 2] );
			expect( entity.GetComponent( NativeMove )!.Transform )
				.toBe( entity.Transform );
			expect( engine.ports.render.sent[0] ).toMatchObject( {
				transform: [1, -2, 2, 0, 0, 0, 1],
			} );
		},
	);
	for ( const dense of [false, true] ) {
		const mode = dense ? "dense" : "standalone";

		it(
			`${ mode }: writes native positions and rotations without a basis `
				+ "conversion",
			() => {
				const store = dense ? new CSTransformStore() : null;
				const transform = new Transform( store );
				const rotation = FQuat.FromYawPitch( 0.7, -0.4 );

				expect( transform.Basis ).toBe( "blender" );
				transform.Teleport( new FVec3( 2, -3, 5 ), rotation );
				Close( transform.ToFlat(), [2, -3, 5, ...rotation.ToTuple()] );
				Close( Read( transform, 0 ), transform.ToFlat() );
				if ( store ) {
					Close(
						[...store.Poses.subarray( 0, 7 )],
						transform.ToFlat(),
					);
				}
			},
		);

		it(
			`${ mode }: interpolates all axes and retains native history `
				+ "across release",
			() => {
				const store = dense ? new CSTransformStore() : null;
				const transform = new Transform( store );
				const first = FQuat.FromYawPitch( 0.2, -0.1 );
				const last = FQuat.FromYawPitch( 0.6, 0.3 );

				transform.PushPhysicsPose( new FVec3( 2, -3, 5 ), first, 1 );
				transform.PushPhysicsPose( new FVec3( 6, 1, 9 ), last, 2 );
				const expected = [
					4,
					-1,
					7,
					...FQuat.Slerp( first, last, 0.5 ).ToTuple(),
				];

				Close( Read( transform, 1.5 ), expected );
				if ( store ) {
					const out = new Float64Array( 7 );

					store.History.WriteInterpolated(
						store.HistorySlots[transform.Slot]!, 1.5, out, 0,
					);
					Close( [...out], expected );
				}
				transform.Release();
				if ( store ) {
					new Transform( store ).Teleport(
						new FVec3( 100, 200, 300 ),
					);
				}
				Close( Read( transform, 1.5 ), expected );
				Close( transform.Position.ToTuple(), [6, 1, 9] );
			},
		);

		it(
			`${ mode }: simulated targets and teleport use the same basis`,
			() => {
				const transform = new Transform(
					dense ? new CSTransformStore() : null,
				);
				const turn = FQuat.FromYawPitch( Math.PI / 2, 0 );

				transform.Teleport( new FVec3( 1, 2, 3 ), turn );
				transform.PushTargetPose( 1 );
				transform.PushSimulatedPose( new FVec3( 4, 5, 6 ), turn, 2 );
				Close( Read( transform, 2 ), [4, 5, 6, ...turn.ToTuple()] );
				Close( transform.Position.ToTuple(), [1, 2, 3] );
				transform.Teleport( new FVec3( -1, -2, -3 ), FQuat.Identity() );
				Close( Read( transform, 1.5 ), [-1, -2, -3, 0, 0, 0, 1] );
				Close( transform.PreviousPosition.ToTuple(), [-1, -2, -3] );
			},
		);
	}

	it(
		"keeps legacy views explicit while sharing the Blender storage "
			+ "contract",
		() => {
			const store = new CSTransformStore();
			const transform = new Transform( store, "legacy" );
			const rotation = FQuat.FromLegacyYawPitch( 0.4, -0.2 );
			const expected = new Float64Array( 7 );
			const oldPose = [2, 3, -4, ...rotation.ToTuple()];

			WriteBlenderPose( oldPose, 0, expected, 0 );
			transform.PushPhysicsPose( new FVec3( 2, 3, -4 ), rotation, 1 );
			Close( [...store.Poses.subarray( 0, 7 )], [...expected] );
			Close( Read( transform, 1 ), oldPose );
			transform.Release();
			Close( Read( transform, 1 ), oldPose );
		},
	);
} );
