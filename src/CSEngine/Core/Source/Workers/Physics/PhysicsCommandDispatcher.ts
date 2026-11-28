// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSLogger } from "../../Logging/Logger";
import { EPhysOpType, EPhysQueryType, EPhysState } from "../Common/CommonEnums";
import { CSPhysicsCommandWriter } from "../Protocol/PhysicsCommandBuffer";
import type {
	FPhysicsCommand,
	FPhysicsToGameLogicMessage,
	FPhysicsWorldSettingsDescriptor,
} from "../Protocol/PhysicsGameLogicProtocol";
import { RotateLegacyCommand } from "./PhysicsBasis";
import type { FBodyEntry, CSPhysicsBodies } from "./PhysicsBodies";
import type { CSPhysicsCharacters } from "./PhysicsCharacters";
import type { CSPhysicsQueries } from "./PhysicsQueries";

interface IWorldCommands {
	IsZUp(): boolean;
	UsesLegacyCoordinates(): boolean;
	CreateWorld( settings: FPhysicsWorldSettingsDescriptor ): void;
	SetSdfChunk(
		command: Extract<FPhysicsCommand, { operation: EPhysOpType.SdfChunk; }>,
		rotation: number,
	): void;
	RemoveSdfChunk( key: string ): void;
	AdvanceRenderVersion( version: number ): void;
}

/** Walks command batches and routes commands in wire order. */
export class CSPhysicsCommandDispatcher {
	public constructor(
		private readonly _bodies: CSPhysicsBodies,
		private readonly _characters: CSPhysicsCharacters<FBodyEntry>,
		private readonly _queries: CSPhysicsQueries,
		private readonly _world: IWorldCommands,
	) {
	}

	/**
	 * Commands as objects (tests, tools): written into a batch and applied as
	 * the game logic's are.
	 */
	public ApplyCommands(
		commands: FPhysicsCommand[],
		reply: ( message: FPhysicsToGameLogicMessage ) => void,
	): void {
		const writer = new CSPhysicsCommandWriter();

		for ( const command of commands ) {
			writer.Write( command );
		}
		this.ApplyBatch( writer.Data, writer.Length, writer.Objects, reply );
	}

	/**
	 * A frame's commands (`length` doubles of `data`, the PhysicsCommandBuffer
	 * layout; `objects` - the rare ones it names), read in place. `reply`
	 * receives what travels back at once: the sync acks, and the answers to
	 * the queries (one message for all of them, at the end).
	 */
	public ApplyBatch(
		data: Float64Array,
		length: number,
		objects: readonly FPhysicsCommand[] | null,
		reply: ( message: FPhysicsToGameLogicMessage ) => void,
	): void {
		let object = 0;
		let i = 0;

		this._queries.Reset();
		while ( i < length ) {
			const operation = data[i] as EPhysOpType;
			const size = CSPhysicsCommandDispatcher.CommandSizeInternal(
				operation, data, i,
			);

			try {
				if ( size === 1 ) {
					this.ApplyObjectInternal( objects![object++]! );
				} else {
					if ( this._world.UsesLegacyCoordinates() ) {
						RotateLegacyCommand( operation, data, i + 1 );
					}
					this.ApplyCommandInternal( operation, data, i + 1, reply );
				}
			} catch ( error ) {
				CSLogger.LogException(
					error,
					`[PhysicsWorld] command ${ String( operation ) } failed:`,
				);
			}
			i += size;
		}
		this._queries.SendAnswers( reply );
	}

	/**
	 * Doubles a command takes (with its opcode); 1 - a rare one, the next of
	 * the batch's objects.
	 */
	private static CommandSizeInternal(
		operation: EPhysOpType,
		data: Float64Array,
		at: number,
	): number {
		switch ( operation ) {
			case EPhysOpType.RemoveBody:
			case EPhysOpType.Sync:
				return 2;
			case EPhysOpType.SetPose:
			case EPhysOpType.SetKinematicTarget:
				return 9;
			case EPhysOpType.SetLinearVelocity:
			case EPhysOpType.SetAngularVelocity:
				return 5;
			case EPhysOpType.ApplyImpulse:
				return 8;
			case EPhysOpType.SetAwake:
				return 3;
			case EPhysOpType.MoveCharacter:
				return 11;
			case EPhysOpType.CharacterIntent:
				return 12;
			case EPhysOpType.Query:
				return data[at + 2] === EPhysQueryType.AwakeState ? 4 : 14;
			default:
				return 1;
		}
	}

	/** One command of a batch; its fields start at `at` (after the opcode). */
	private ApplyCommandInternal(
		operation: EPhysOpType,
		d: Float64Array,
		at: number,
		reply: ( message: FPhysicsToGameLogicMessage ) => void,
	): void {
		switch ( operation ) {
			case EPhysOpType.RemoveBody:
				this._bodies.RemoveBody( d[at]!, this._characters );
				break;
			case EPhysOpType.SetPose:
				this._bodies.Teleport(
					d[at]!, d, at + 1, this._characters,
					this._world.IsZUp(), this._world.UsesLegacyCoordinates(),
				);
				break;
			case EPhysOpType.SetKinematicTarget:
			case EPhysOpType.SetLinearVelocity:
			case EPhysOpType.SetAngularVelocity:
			case EPhysOpType.ApplyImpulse:
			case EPhysOpType.SetAwake:
				this._bodies.ApplyMotion( operation, d, at );
				break;
			case EPhysOpType.MoveCharacter:
				this._characters.QueueCharacterMove( d, at );
				break;
			case EPhysOpType.CharacterIntent:
				this._characters.SetIntent( d, at );
				break;
			case EPhysOpType.Query:
				this._queries.RunQuery(
					d, at,
					this._world.IsZUp(), this._world.UsesLegacyCoordinates(),
				);
				break;
			case EPhysOpType.Sync:
				// the queries before it are answered before it
				this._queries.SendAnswers( reply );
				reply( { state: EPhysState.SyncAck, token: d[at]! } );
				break;
		}
	}

	/** A rare command, as it came. */
	private ApplyObjectInternal( command: FPhysicsCommand ): void {
		switch ( command.operation ) {
			case EPhysOpType.SpawnBody:
				this._bodies.SpawnBody(
					command, this._characters,
					this._world.IsZUp(), this._world.UsesLegacyCoordinates(),
				);
				this._world.AdvanceRenderVersion( command.renderVersion ?? 0 );
				break;
			case EPhysOpType.BindRenderPose: {
				this._bodies.BindRenderPose(
					command.entityId, command.renderSlot, command.renderVersion,
				);
				this._world.AdvanceRenderVersion( command.renderVersion );
				break;
			}
			case EPhysOpType.SetCharacterMover:
				this._characters.SetCharacterMover(
					command.entityId, command.mover,
				);
				break;
			case EPhysOpType.ResetWorld:
				this._world.CreateWorld( command.settings );
				break;
			case EPhysOpType.SdfChunk:
				this._world.SetSdfChunk(
					command, Number( this._world.UsesLegacyCoordinates() ),
				);
				break;
			case EPhysOpType.RemoveSdfChunk:
				this._world.RemoveSdfChunk( command.key );
				break;
		}
	}
}

/** @deprecated Use CSPhysicsCommandDispatcher. */
export { CSPhysicsCommandDispatcher as PhysicsCommandDispatcher };
