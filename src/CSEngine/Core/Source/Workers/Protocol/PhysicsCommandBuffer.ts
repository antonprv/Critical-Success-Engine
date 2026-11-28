// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysOpType, EPhysQueryType } from "../Common/CommonEnums";
import { CSBufferPool } from "../Common/BufferPool";
import type {
	FCharacterMoveOptionsDescriptor,
	FPhysicsCommand,
	FPhysicsQuery,
} from "./PhysicsGameLogicProtocol";
import type { FFlatTransform } from "./TransformProtocol";

/*
 * The game logic's commands to the physics, a frame's worth in one Float64Array
 * (fixed layout, fields in order, no tags): the opcode, then its fields.
 *
 *   RemoveBody           entity
 *   SetPose              entity, position xyz, rotation xyzw
 *   SetKinematicTarget   entity, position xyz, rotation xyzw
 *   SetLinearVelocity    entity, xyz
 *   SetAngularVelocity   entity, xyz
 *   ApplyImpulse         entity, impulse xyz, offset xyz
 *   SetAwake             entity, awake (0/1)
 *   MoveCharacter        entity, velocity xyz, layer, mask, then the options
 *                        maxSlideIterations, skinWidth, maxFloorAngleDegrees,
 *                        floorProbeDistance (NaN: not given)
 *   CharacterIntent      entity, wish xyz, jump, noclip, noclipSpeed,
 *                        velocity given (0/1), velocity xyz
 *   Query                queryId, query type, then by type:
 *     SweepSphere          origin xyz, direction xyz, maxDistance, radius,
 *                          layer, mask, excluded entity (NaN: none)
 *     SweepProjectile      entity, position xyz, velocity xyz, dt, radius,
 *                          layer, mask
 *     AwakeState           entity
 *   Sync                 token
 *
 * The rest (a spawn with its shape, a world reset, a character's mover, SDF
 * chunks) are rare and of any size: the opcode alone, and the command itself
 * is the next one of the batch's objects - the order of the frame is kept.
 */

/**
 * Doubles a query result takes in the physics' answer (see WriteQueryResult).
 */
// [queryId, hit (or awake) 0/1, position xyz, point xyz, normal xyz, distance,
//  hitEntityId]
export const QUERY_RESULT_STRIDE = 13;

/** The longest command (a query), in doubles. */
const LongestCommand = 16;

/** NaN: an optional field that was not given. */
function Optional( value: number | undefined ): number {
	return value === undefined ? NaN : value;
}

/**
 * Writes the commands of a frame (see the layout above) into a buffer from a
 * pool; once it is sent, Detach goes on in another buffer.
 */
export class CSPhysicsCommandWriter {
	private _data: Float64Array<ArrayBuffer>;

	private _length = 0;

	private _objects: FPhysicsCommand[] | null = null;

	public constructor(
		private readonly _pool = new CSBufferPool( 64, 1024 ),
	) {
		this._data = new Float64Array( this._pool.Take( 0 ) );
	}

	/** Where command buffers given back go (the physics returns them). */
	public get Pool(): CSBufferPool {
		return this._pool;
	}

	/** The commands so far: Length doubles of Data, and the rare ones. */
	public get Data(): Float64Array<ArrayBuffer> {
		return this._data;
	}

	public get Length(): number {
		return this._length;
	}

	public get Objects(): FPhysicsCommand[] | null {
		return this._objects;
	}

	public get Empty(): boolean {
		return this._length === 0;
	}

	/**
	 * The commands were sent and their buffer transferred: the writer goes on
	 * in a fresh one (the old one comes back to the pool once read).
	 */
	public Detach(): void {
		this._data = new Float64Array( this._pool.Take( 0 ) );
		this.Clear();
	}

	/** Drops what was written (the buffer stays for the next commands). */
	public Clear(): void {
		this._length = 0;
		this._objects = null;
	}

	/** Room for one more command (the longest one). */
	private ReserveInternal(): Float64Array {
		if ( this._length + LongestCommand > this._data.length ) {
			const grown = new Float64Array(
				this._pool.Take( ( this._length + LongestCommand ) * 8 ),
			);
			grown.set( this._data.subarray( 0, this._length ) );
			this._pool.Return( this._data.buffer );
			this._data = grown;
		}
		return this._data;
	}

	public RemoveBody( entityId: number ): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.RemoveBody;
		d[i++] = entityId;
		this._length = i;
	}

	/** SetPose or SetKinematicTarget: [x, y, z, qx, qy, qz, qw]. */
	public Pose(
		operation: EPhysOpType.SetPose | EPhysOpType.SetKinematicTarget,
		entityId: number,
		pose: ArrayLike<number>,
	): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = operation;
		d[i++] = entityId;
		for ( let k = 0; k < 7; k++ ) {
			d[i++] = pose[k]!;
		}
		this._length = i;
	}

	/** SetLinearVelocity or SetAngularVelocity. */
	public Velocity(
		operation: EPhysOpType.SetLinearVelocity | EPhysOpType.SetAngularVelocity,
		entityId: number,
		x: number,
		y: number,
		z: number,
	): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = operation;
		d[i++] = entityId;
		d[i++] = x;
		d[i++] = y;
		d[i++] = z;
		this._length = i;
	}

	public ApplyImpulse(
		entityId: number,
		x: number, y: number, z: number,
		offsetX: number, offsetY: number, offsetZ: number,
	): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.ApplyImpulse;
		d[i++] = entityId;
		d[i++] = x;
		d[i++] = y;
		d[i++] = z;
		d[i++] = offsetX;
		d[i++] = offsetY;
		d[i++] = offsetZ;
		this._length = i;
	}

	public SetAwake( entityId: number, awake: boolean ): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.SetAwake;
		d[i++] = entityId;
		d[i++] = awake ? 1 : 0;
		this._length = i;
	}

	public MoveCharacter(
		entityId: number,
		x: number, y: number, z: number,
		layer: number,
		mask: number,
		options?: FCharacterMoveOptionsDescriptor,
	): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.MoveCharacter;
		d[i++] = entityId;
		d[i++] = x;
		d[i++] = y;
		d[i++] = z;
		d[i++] = layer;
		d[i++] = mask;
		d[i++] = Optional( options?.maxSlideIterations );
		d[i++] = Optional( options?.skinWidth );
		d[i++] = Optional( options?.maxFloorAngleDegrees );
		d[i++] = Optional( options?.floorProbeDistance );
		this._length = i;
	}

	/** velocity: the one a script set (null: none). */
	public CharacterIntent(
		entityId: number,
		wishX: number, wishY: number, wishZ: number,
		jump: boolean,
		noclip: boolean,
		noclipSpeed: number,
		velocity: ArrayLike<number> | null,
	): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.CharacterIntent;
		d[i++] = entityId;
		d[i++] = wishX;
		d[i++] = wishY;
		d[i++] = wishZ;
		d[i++] = jump ? 1 : 0;
		d[i++] = noclip ? 1 : 0;
		d[i++] = noclipSpeed;
		d[i++] = velocity ? 1 : 0;
		d[i++] = velocity ? velocity[0]! : 0;
		d[i++] = velocity ? velocity[1]! : 0;
		d[i++] = velocity ? velocity[2]! : 0;
		this._length = i;
	}

	public SweepSphere(
		queryId: number,
		originX: number, originY: number, originZ: number,
		directionX: number, directionY: number, directionZ: number,
		maxDistance: number,
		radius: number,
		layer: number,
		mask: number,
		excludeEntityId?: number,
	): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.Query;
		d[i++] = queryId;
		d[i++] = EPhysQueryType.SweepSphere;
		d[i++] = originX;
		d[i++] = originY;
		d[i++] = originZ;
		d[i++] = directionX;
		d[i++] = directionY;
		d[i++] = directionZ;
		d[i++] = maxDistance;
		d[i++] = radius;
		d[i++] = layer;
		d[i++] = mask;
		d[i++] = Optional( excludeEntityId );
		this._length = i;
	}

	public SweepProjectile(
		queryId: number,
		entityId: number,
		position: ArrayLike<number>,
		velocity: ArrayLike<number>,
		dt: number,
		radius: number,
		layer: number,
		mask: number,
	): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.Query;
		d[i++] = queryId;
		d[i++] = EPhysQueryType.SweepProjectile;
		d[i++] = entityId;
		d[i++] = position[0]!;
		d[i++] = position[1]!;
		d[i++] = position[2]!;
		d[i++] = velocity[0]!;
		d[i++] = velocity[1]!;
		d[i++] = velocity[2]!;
		d[i++] = dt;
		d[i++] = radius;
		d[i++] = layer;
		d[i++] = mask;
		this._length = i;
	}

	public AwakeState( queryId: number, entityId: number ): void {
		const d = this.ReserveInternal();
		let i = this._length;

		d[i++] = EPhysOpType.Query;
		d[i++] = queryId;
		d[i++] = EPhysQueryType.AwakeState;
		d[i++] = entityId;
		this._length = i;
	}

	public Sync( token: number ): void {
		const d = this.ReserveInternal();

		d[this._length] = EPhysOpType.Sync;
		d[this._length + 1] = token;
		this._length += 2;
	}

	/** A rare command, kept as it is (its place in the frame is kept). */
	public Object( command: FPhysicsCommand ): void {
		const d = this.ReserveInternal();

		d[this._length++] = command.operation;
		( this._objects ??= [] ).push( command );
	}

	/** Any command, by its fields (tests, and the object API of the world). */
	public Write( command: FPhysicsCommand ): void {
		switch ( command.operation ) {
			case EPhysOpType.RemoveBody:
				this.RemoveBody( command.entityId );
				break;
			case EPhysOpType.SetPose:
			case EPhysOpType.SetKinematicTarget:
				this.Pose(
					command.operation,
					command.entityId,
					command.transform,
				);
				break;
			case EPhysOpType.SetLinearVelocity:
			case EPhysOpType.SetAngularVelocity:
				this.Velocity(
					command.operation, command.entityId, ...command.velocity,
				);
				break;
			case EPhysOpType.ApplyImpulse:
				this.ApplyImpulse(
					command.entityId, ...command.impulse, ...command.offset,
				);
				break;
			case EPhysOpType.SetAwake:
				this.SetAwake( command.entityId, command.awake );
				break;
			case EPhysOpType.MoveCharacter:
				this.MoveCharacter(
					command.entityId, ...command.velocity, command.layer,
					command.mask, command.options,
				);
				break;
			case EPhysOpType.CharacterIntent:
				this.CharacterIntent(
					command.entityId, ...command.wish, command.jump,
					command.noclip, command.noclipSpeed,
					command.velocity ?? null,
				);
				break;
			case EPhysOpType.Query:
				this.QueryInternal( command.queryId, command.query );
				break;
			case EPhysOpType.Sync:
				this.Sync( command.token );
				break;
			default:
				this.Object( command );
		}
	}

	private QueryInternal( queryId: number, query: FPhysicsQuery ): void {
		switch ( query.type ) {
			case EPhysQueryType.SweepSphere:
				this.SweepSphere(
					queryId, ...query.origin, ...query.direction,
					query.maxDistance, query.radius, query.layer, query.mask,
					query.excludeEntityId,
				);
				break;
			case EPhysQueryType.SweepProjectile:
				this.SweepProjectile(
					queryId, query.entityId, query.position, query.velocity,
					query.dt, query.radius, query.layer, query.mask,
				);
				break;
			case EPhysQueryType.AwakeState:
				this.AwakeState( queryId, query.entityId );
				break;
		}
	}
}

/**
 * The commands as objects again (tests and tools; the physics reads in place).
 */
export function ReadPhysicsCommands(
	data: ArrayLike<number>,
	length: number,
	objects: readonly FPhysicsCommand[] | null,
): FPhysicsCommand[] {
	const commands: FPhysicsCommand[] = [];
	const tuple3 = ( at: number ): [number, number, number] => (
		[data[at]!, data[at + 1]!, data[at + 2]!]
	);
	const given = ( at: number ): number | undefined => (
		Number.isNaN( data[at] ) ? undefined : data[at]!
	);
	let object = 0;
	let i = 0;

	while ( i < length ) {
		const operation = data[i++] as EPhysOpType;
		const entityId = data[i]!;

		switch ( operation ) {
			case EPhysOpType.RemoveBody:
				commands.push( { operation, entityId } );
				i += 1;
				break;
			case EPhysOpType.SetPose:
			case EPhysOpType.SetKinematicTarget:
				commands.push( {
					operation,
					entityId,
					transform: Array.from(
						{ length: 7 },
						( _, k ) => data[i + 1 + k]!,
					) as FFlatTransform,
				} );
				i += 8;
				break;
			case EPhysOpType.SetLinearVelocity:
			case EPhysOpType.SetAngularVelocity:
				commands.push(
					{ operation, entityId, velocity: tuple3( i + 1 ) },
				);
				i += 4;
				break;
			case EPhysOpType.ApplyImpulse:
				commands.push( {
					operation,
					entityId,
					impulse: tuple3( i + 1 ),
					offset: tuple3( i + 4 ),
				} );
				i += 7;
				break;
			case EPhysOpType.SetAwake:
				commands.push(
					{ operation, entityId, awake: data[i + 1] === 1 },
				);
				i += 2;
				break;
			case EPhysOpType.MoveCharacter: {
				const options: FCharacterMoveOptionsDescriptor = {};
				const names = [
					"maxSlideIterations", "skinWidth", "maxFloorAngleDegrees",
					"floorProbeDistance",
				] as const;

				names.forEach( ( name, k ) => {
					const value = given( i + 6 + k );

					if ( value !== undefined ) {
						options[name] = value;
					}
				} );
				commands.push( {
					operation,
					entityId,
					velocity: tuple3( i + 1 ),
					layer: data[i + 4]!,
					mask: data[i + 5]!,
					...( Object.keys( options ).length > 0 ? { options } : {} ),
				} );
				i += 10;
				break;
			}
			case EPhysOpType.CharacterIntent:
				commands.push( {
					operation,
					entityId,
					wish: tuple3( i + 1 ),
					jump: data[i + 4] === 1,
					noclip: data[i + 5] === 1,
					noclipSpeed: data[i + 6]!,
					...( data[i + 7] === 1
						? { velocity: tuple3( i + 8 ) }
						: {} ),
				} );
				i += 11;
				break;
			case EPhysOpType.Query: {
				const queryId = entityId;
				const type = data[i + 1] as EPhysQueryType;
				let query: FPhysicsQuery;

				i += 2;
				if ( type === EPhysQueryType.SweepSphere ) {
					const exclude = given( i + 10 );

					query = {
						type,
						origin: tuple3( i ),
						direction: tuple3( i + 3 ),
						maxDistance: data[i + 6]!,
						radius: data[i + 7]!,
						layer: data[i + 8]!,
						mask: data[i + 9]!,
						...( exclude !== undefined
							? { excludeEntityId: exclude }
							: {} ),
					};
					i += 11;
				} else if ( type === EPhysQueryType.SweepProjectile ) {
					query = {
						type,
						entityId: data[i]!,
						position: tuple3( i + 1 ),
						velocity: tuple3( i + 4 ),
						dt: data[i + 7]!,
						radius: data[i + 8]!,
						layer: data[i + 9]!,
						mask: data[i + 10]!,
					};
					i += 11;
				} else {
					query = { type, entityId: data[i]! };
					i += 1;
				}
				commands.push( { operation, queryId, query } );
				break;
			}
			case EPhysOpType.Sync:
				commands.push( { operation, token: entityId } );
				i += 1;
				break;
			default:
				commands.push( objects![object++]! );
		}
	}
	return commands;
}

/** Legacy constructor name. Same function as {@link CSPhysicsCommandWriter}. */
export { CSPhysicsCommandWriter as PhysicsCommandWriter };
