// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysState } from "../Source/Workers/Common/CommonEnums";
import {
	QUERY_RESULT_STRIDE,
	ReadPhysicsCommands,
} from "../Source/Workers/Protocol/PhysicsCommandBuffer";
import type {
	FGameLogicToPhysicsMessage,
	FPhysicsCommand,
	FPhysicsToGameLogicMessage,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";

/** The commands of a message the game logic sent the physics, as objects. */
export function SentCommands( message: unknown ): FPhysicsCommand[] {
	const { commands, length, objects } = message as FGameLogicToPhysicsMessage;

	return ReadPhysicsCommands( commands, length, objects );
}

/** A query's answer as the tests write it: any of the result's fields. */
interface AnswerFields {
	hit?: boolean;
	awake?: boolean;
	position?: readonly number[];
	point?: readonly number[];
	normal?: readonly number[];
	distance?: number;
	hitEntityId?: number;
}

/** The physics' answer to one query (the message it sends for a batch). */
export function Answer( answer: {
	queryId: number;
	result: AnswerFields;
} ): FPhysicsToGameLogicMessage {
	const { queryId, result } = answer;
	const results = new Float64Array( QUERY_RESULT_STRIDE );

	results[0] = queryId;
	results[1] = ( result.hit ?? result.awake ) ? 1 : 0;
	results.set( result.position ?? [0, 0, 0], 2 );
	results.set( result.point ?? [0, 0, 0], 5 );
	results.set( result.normal ?? [0, 0, 0], 8 );
	results[11] = result.distance ?? 0;
	results[12] = result.hitEntityId ?? 0;
	return { state: EPhysState.QueryResult, count: 1, results, buffers: null };
}

/** The answers in the physics' replies: [queryId, the answer's doubles]. */
export function Answers(
	replies: readonly FPhysicsToGameLogicMessage[],
): [number, number[]][] {
	return replies.flatMap( ( reply ) => {
		if ( reply.state !== EPhysState.QueryResult ) {
			return [];
		}
		return Array.from( { length: reply.count }, ( _, i ) => {
			const at = i * QUERY_RESULT_STRIDE;
			const answer = Array.from(
				reply.results.subarray( at, at + QUERY_RESULT_STRIDE ),
			);

			return [answer[0]!, answer.slice( 1 )] as [number, number[]];
		} );
	} );
}
