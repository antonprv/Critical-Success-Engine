// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	EPhysBodyType, type EPhysObjectKind,
} from "../../Workers/Common/CommonEnums";
import {
	BODY_STRIDE, CHARACTER_STRIDE,
} from "../../Workers/Protocol/TransformProtocol";
import { CSTransformQuaternionProxy, CSTransformVectorProxy } from "../Core/TransformStore";
import type { FQuat } from "../Math/Quat";
import type { FVec3 } from "../Math/Vec3";
import { WriteBlenderPose } from "../Math/WorldBasis";
import type { FSpawnBodyArgs } from "./PhysicsBodyCommands";
import type {
	CSPhysicsRenderBindings, FRenderBindingRecord,
} from "./PhysicsRenderBindings";

/**
 * Latest simulation state of a dynamic/kinematic body, refreshed every physics
 * step, in Blender world axes (+X right, +Y forward, +Z up).
 * Objects are reused - copy what you keep. GetLegacyBodyState provides the
 * explicitly named version-1 view for code still awaiting migration.
 */
export interface FBodyState {
	readonly Position: FVec3;
	readonly Rotation: FQuat;
	readonly LinearVelocity: FVec3;
	readonly AngularVelocity: FVec3;
}

/** Latest character result in Blender world coordinates. */
export interface FCharacterState {
	IsOnFloor: boolean;
	readonly FloorNormal: FVec3;
	/** Entity id of whatever the character stood on (0 = nothing). */
	GroundEntityId: number;
	/** Plane-clipped velocity after sliding. */
	readonly Velocity: FVec3;
}

interface FTrackedCharacterState extends FCharacterState {
	readonly Legacy: FCharacterState;
}

interface FTrackedBodyState extends FBodyState {
	readonly Legacy: FBodyState;
	readonly Binding: FRenderBindingRecord | undefined;
}

/** Holds reusable views of the latest simulation state. */
export class CSPhysicsEntityStates {
	private readonly _kinds = new Map<number, EPhysObjectKind>();

	private readonly _bodies = new Map<number, FTrackedBodyState>();

	private readonly _characters = new Map<number, FTrackedCharacterState>();

	public SetKind( entityId: number, kind: EPhysObjectKind ): void {
		this._kinds.set( entityId, kind );
	}

	public TrackBody(
		args: FSpawnBodyArgs,
		binding: FRenderBindingRecord | undefined,
	): void {
		if ( args.bodyType !== EPhysBodyType.Static ) {
			const arrays = { Poses: new Float64Array( 13 ) };

			WriteBlenderPose( args.transform, 0, arrays.Poses, 0 );
			const view = ( legacy: boolean ): FBodyState => ( {
				Position: new CSTransformVectorProxy( arrays, 0, legacy ),
				Rotation: new CSTransformQuaternionProxy( arrays, 3, legacy ),
				LinearVelocity: new CSTransformVectorProxy( arrays, 7, legacy ),
				AngularVelocity: new CSTransformVectorProxy( arrays, 10, legacy ),
			} );

			this._bodies.set( args.entityId, {
				...view( false ), Binding: binding, Legacy: view( true ),
			} );
		}
	}

	public Remove( entityId: number ): void {
		this._kinds.delete( entityId );
		this._bodies.delete( entityId );
		this._characters.delete( entityId );
	}

	public Clear(): void {
		this._kinds.clear();
		this._bodies.clear();
		this._characters.clear();
	}

	/** Latest body pose and velocities in Blender world coordinates. */
	public GetBodyState( entityId: number ): FBodyState | undefined {
		return this._bodies.get( entityId );
	}

	/** Version-1 coordinate view of the same cached body state. */
	public GetLegacyBodyState( entityId: number ): FBodyState | undefined {
		return this._bodies.get( entityId )?.Legacy;
	}

	public GetCharacterState( entityId: number ): FCharacterState | undefined {
		return this._characters.get( entityId );
	}

	/** Version-1 view of the same cached character result. */
	public GetLegacyCharacterState(
		entityId: number,
	): FCharacterState | undefined {
		return this._characters.get( entityId )?.Legacy;
	}

	public GetKind( entityId: number ): EPhysObjectKind | undefined {
		return this._kinds.get( entityId );
	}

	/**
	 * Registers a character so its per-step results get tracked. Called by
	 * CharacterBody.
	 */
	public RegisterCharacter( entityId: number ): FCharacterState {
		const arrays = { Poses: new Float64Array( [0, 0, 1, 0, 0, 0] ) };
		const state: FCharacterState = {
			IsOnFloor: false,
			FloorNormal: new CSTransformVectorProxy( arrays, 0 ),
			GroundEntityId: 0,
			Velocity: new CSTransformVectorProxy( arrays, 3 ),
		};
		const legacy: FCharacterState = {
			get IsOnFloor() {
				return state.IsOnFloor;
			},
			set IsOnFloor( value ) {
				state.IsOnFloor = value;
			},
			get GroundEntityId() {
				return state.GroundEntityId;
			},
			set GroundEntityId( value ) {
				state.GroundEntityId = value;
			},
			FloorNormal: new CSTransformVectorProxy( arrays, 0, true ),
			Velocity: new CSTransformVectorProxy( arrays, 3, true ),
		};
		const tracked = Object.assign( state, { Legacy: legacy } );
		this._characters.set( entityId, tracked );
		return tracked;
	}

	public Apply(
		bodyBuffer: ArrayBuffer, bodyCount: number,
		characterBuffer: ArrayBuffer, characterCount: number,
		bindings: Pick<CSPhysicsRenderBindings, "NotePose">,
	): void {
		const bodies = new Float64Array( bodyBuffer );

		for ( let i = 0; i < bodyCount; i++ ) {
			const b = i * BODY_STRIDE;
			const state = this._bodies.get( bodies[b]! );

			if ( !state ) {
				continue;
			} // removed on our side while this snapshot was in flight

			const binding = state.Binding;

			if ( binding ) {
				bindings.NotePose( binding );
			}

			state.Legacy.Position.Set(
				bodies[b + 1]!,
				bodies[b + 2]!,
				bodies[b + 3]!,
			);
			state.Legacy.Rotation.Set(
				bodies[b + 4]!,
				bodies[b + 5]!,
				bodies[b + 6]!,
				bodies[b + 7]!,
			);
			state.Legacy.LinearVelocity.Set(
				bodies[b + 8]!,
				bodies[b + 9]!,
				bodies[b + 10]!,
			);
			state.Legacy.AngularVelocity.Set(
				bodies[b + 11]!,
				bodies[b + 12]!,
				bodies[b + 13]!,
			);
		}

		const characters = new Float64Array( characterBuffer );

		for ( let i = 0; i < characterCount; i++ ) {
			const c = i * CHARACTER_STRIDE;
			const state = this._characters.get( characters[c]! )?.Legacy;

			if ( !state ) {
				continue;
			}

			state.IsOnFloor = characters[c + 1] === 1;
			state.FloorNormal.Set(
				characters[c + 2]!,
				characters[c + 3]!,
				characters[c + 4]!,
			);
			state.GroundEntityId = characters[c + 5]!;
			state.Velocity.Set(
				characters[c + 6]!,
				characters[c + 7]!,
				characters[c + 8]!,
			);
		}
	}
}

/** @deprecated Use FBodyState. */
export type { FBodyState as BodyState };

/** @deprecated Use FCharacterState. */
export type { FCharacterState as CharacterState };

/** @deprecated Use CSPhysicsEntityStates. */
export { CSPhysicsEntityStates as PhysicsEntityStates };
