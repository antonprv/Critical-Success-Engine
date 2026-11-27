// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysBodyType } from "../Common/CommonEnums";
import type {
	FCharacterMoveOptionsDescriptor, FCharacterMoverDescriptor,
} from "../Protocol/PhysicsGameLogicProtocol";
import type { FFlatTransform } from "../Protocol/TransformProtocol";
import { ReadView, type IPhysicsBridgeExports } from "./PhysicsBridgeContract";

type FTuple3 = [number, number, number];

interface ICharacterBody {
	entityId: number;
	handle: number;
	bodyType: EPhysBodyType;
}

/**
 * Defaults identical to Framework.Physics.CharacterMoveOptions /
 * PhysicsWorldSettings in C#.
 */
const DefaultCharacterOptions: Required<FCharacterMoveOptionsDescriptor> = {
	maxSlideIterations: 4,
	skinWidth: 0.015,
	maxFloorAngleDegrees: 46,
	floorProbeDistance: 0.08,
};

interface TCharacterEntry<TBody> {
	entity: TBody;
	/**
	 * The character's authoritative position. Deliberately NOT read back from
	 * the CSPhysics body: after Step() the kinematic body has been integrated
	 * by its own velocity (pose + v*dt), so reading it would move the character
	 * twice per tick. (The Godot original keeps the position on the node and
	 * only ever *writes* the body pose, for the same reason.)
	 */
	position: FTuple3;
	radius: number;
	cylinderLength: number;
	/**
	 * Moved by the physics itself inside its step (SetCharacterMover): no
	 * MoveCharacter here, its state is read back after each step.
	 */
	controlled: boolean;
	pending: {
		velocity: FTuple3;
		layer: number;
		mask: number;
		options: Required<FCharacterMoveOptionsDescriptor>;
	} | null;

	// Results of the most recent MoveCharacter, reported every step until the
	// next one replaces them.
	isOnFloor: boolean;
	floorNormal: FTuple3;
	groundEntityId: number;
	velocity: FTuple3;
}

/** Owns character movement and the results used to pack a physics step. */
export class CSPhysicsCharacters<TBody extends ICharacterBody> {
	private readonly _characters = new Map<number, TCharacterEntry<TBody>>();

	public constructor(
		private readonly _bridge: IPhysicsBridgeExports,
		private readonly _entities: ReadonlyMap<number, TBody>,
		private readonly _bodyIdToEntity: ReadonlyMap<number, TBody>,
		private readonly _setPoseAwake: (
			body: TBody, x: number, y: number, z: number,
			qx: number, qy: number, qz: number, qw: number,
		) => void,
	) {
	}

	public get Entries(): ReadonlyMap<number, TCharacterEntry<TBody>> {
		return this._characters;
	}

	public Clear(): void {
		this._characters.clear();
	}

	public Remove( entityId: number ): void {
		this._characters.delete( entityId );
	}

	public SetIntent( d: Float64Array, at: number ): void {
		const character = this._characters.get( d[at]! );

		if ( character?.controlled ) {
			this._bridge.SetCharacterIntent(
				character.entity.handle, d[at + 1]!, d[at + 2]!,
				d[at + 3]!,
				d[at + 4] === 1, d[at + 5] === 1, d[at + 6]!,
				d[at + 7] === 1, d[at + 8]!, d[at + 9]!, d[at + 10]!,
			);
		}
	}

	/**
	 * Hands a character to the physics (its traits and mover run inside the
	 * step) or takes it back (null).
	 */
	public SetCharacterMover(
		entityId: number,
		mover: FCharacterMoverDescriptor | null,
	): void {
		const character = this._characters.get( entityId );

		if ( !character ) {
			return;
		}
		const handle = character.entity.handle;

		if ( !mover ) {
			this._bridge.RemoveCharacterController( handle );
			character.controlled = false;
			return;
		}
		const o = { ...DefaultCharacterOptions, ...mover.options };
		const p = mover.profile;
		this._bridge.SetCharacterController(
			handle, character.radius, character.cylinderLength,
			mover.layer | 0, mover.mask | 0,
			o.maxSlideIterations, o.skinWidth, o.maxFloorAngleDegrees,
			o.floorProbeDistance, mover.preset,
			p.GroundAcceleration, p.MaxSpeed, p.GroundFriction,
			p.AirAcceleration, p.AirMaxSpeed, p.AirControl,
			p.JumpHeight, p.JumpBufferTime, p.CoyoteTime,
			mover.doom3JumpHeightInches,
		);
		character.controlled = true;
		character.pending = null;
	}

	/** The state of the characters the physics moved this step. */
	public ReadControlledCharacters(): void {
		if ( !this.HasControlledCharactersInternal() ) {
			return;
		}
		const states = ReadView( this._bridge.GetCharacterStates() );

		for ( let i = 0; i + 11 < states.length; i += 12 ) {
			const entry = this._bodyIdToEntity.get( states[i]! );
			const character = entry && this._characters.get( entry.entityId );

			if ( !character ) {
				continue;
			}
			character.position = [
				states[i + 1]!,
				states[i + 2]!,
				states[i + 3]!,
			];
			character.velocity = [
				states[i + 4]!,
				states[i + 5]!,
				states[i + 6]!,
			];
			character.isOnFloor = states[i + 7] === 1;
			character.floorNormal = [
				states[i + 8]!, states[i + 9]!, states[i + 10]!,
			];
			character.groundEntityId = states[i + 11]!;
		}
	}

	private HasControlledCharactersInternal(): boolean {
		for ( const character of this._characters.values() ) {
			if ( character.controlled ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * A MoveCharacter of a batch (its fields at `at`: entity, velocity, layer,
	 * mask, the options - NaN: the default).
	 */
	public QueueCharacterMove( d: Float64Array, at: number ): void {
		const character = this._characters.get( d[at]! );

		if ( !character ) {
			return;
		}
		const option = ( k: number, fallback: number ): number => (
			Number.isNaN( d[at + 6 + k] ) ? fallback : d[at + 6 + k]!
		);

		character.pending = {
			velocity: [d[at + 1]!, d[at + 2]!, d[at + 3]!],
			layer: d[at + 4]!,
			mask: d[at + 5]!,
			options: {
				maxSlideIterations: option(
					0, DefaultCharacterOptions.maxSlideIterations,
				),
				skinWidth: option( 1, DefaultCharacterOptions.skinWidth ),
				maxFloorAngleDegrees: option(
					2, DefaultCharacterOptions.maxFloorAngleDegrees,
				),
				floorProbeDistance: option(
					3, DefaultCharacterOptions.floorProbeDistance,
				),
			},
		};
	}

	public RegisterCharacter(
		entry: TBody,
		transform: FFlatTransform,
		capsule: { radius: number; cylinderLength: number; },
		zUp: boolean,
	): void {
		this._characters.set( entry.entityId, {
			entity: entry,
			position: [transform[0], transform[1], transform[2]],
			radius: capsule.radius,
			cylinderLength: capsule.cylinderLength,
			controlled: false,
			pending: null,
			isOnFloor: false,
			floorNormal: zUp ? [0, 0, 1] : [0, 1, 0],
			groundEntityId: 0,
			velocity: [0, 0, 0],
		} );
	}

	/**
	 * Engine-side half of Godot CharacterBody3D wrapper.MoveAndSlide: carry
	 * along whatever we stood on last tick, run the collide-and-slide sweep,
	 * write the resulting pose + velocity back to the kinematic body so dynamic
	 * bodies still see and get pushed by the character.
	 */
	public MoveCharacters( dt: number, zUp: boolean ): void {
		for ( const character of this._characters.values() ) {
			const command = character.pending;

			if ( !command || character.controlled ) {
				continue;
			}
			character.pending = null;

			const body = character.entity;
			let [px, py, pz] = character.position;

			// Carry: MoveCharacter is a pure sweep query against wherever
			// things are *right now* - it has no notion of "the floor moved
			// since last tick, bring me with it". So if we were standing on
			// something that can move, ride along with its velocity before
			// sweeping this tick's own input velocity.
			if ( character.isOnFloor && character.groundEntityId !== 0 ) {
				const ground = this._entities.get( character.groundEntityId );

				if ( ground && ground.bodyType !== EPhysBodyType.Static ) {
					const v = this._bridge.GetLinearVelocity( ground.handle );
					px += v[0]! * dt;
					py += v[1]! * dt;
					pz += v[2]! * dt;
				}
			}

			const o = command.options;
			const r = this._bridge.MoveCharacter(
				body.handle, px, py, pz, ...command.velocity, dt,
				character.radius, character.cylinderLength,
				command.layer | 0, command.mask | 0,
				o.maxSlideIterations, o.skinWidth, o.maxFloorAngleDegrees,
				o.floorProbeDistance,
			);

			character.isOnFloor = r[3] === 1;
			character.floorNormal = [r[4]!, r[5]!, r[6]!];
			character.groundEntityId = r[7]!;
			character.velocity = [r[8]!, r[9]!, r[10]!];

			character.position = [r[0]!, r[1]!, r[2]!];
			const pitch = zUp ? Math.SQRT1_2 : 0;
			this._setPoseAwake(
				body, r[0]!, r[1]!, r[2]!, pitch, 0, 0, zUp ? pitch : 1,
			);
			this._bridge.SetLinearVelocity(
				body.handle,
				...( dt > 0 ? character.velocity : ( [0, 0, 0] as FTuple3 ) ),
			);
		}
	}
}

/** @deprecated Use CSPhysicsCharacters. */
export { CSPhysicsCharacters as PhysicsCharacters };
