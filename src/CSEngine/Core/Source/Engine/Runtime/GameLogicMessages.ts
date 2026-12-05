// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EGameLogicMsg, EUiMsg } from "../../Workers/Common/CommonEnums";
import type { FInputEvent, FMainToGameLogicMessage } from "../../Workers/Protocol/GameLogicProtocol";
import type { FUiToGameLogicMessage } from "../../Workers/Protocol/UiProtocol";
import type { CSChannelHub } from "../Core/Channels";
import type { CSSceneManager } from "../Scenes/SceneManager";
import type { CSInputService } from "../Services/InputService";
import type { CSGameFramePause } from "./GameFramePause";
import { ApplyManagedGameDelta, ManagedHotReloadIdentity } from "./ManagedGameHotReload";

export function DispatchMainMessage(
	message: FMainToGameLogicMessage, input: ( event: FInputEvent ) => void,
	pause: Pick<CSGameFramePause, "SetPaused" | "AwaitPhysics">,
	scenes: Pick<CSSceneManager,
		"CaptureAuthoredPoses" | "CaptureInspectorField" | "ApplyMethodBody">,
	scripts: object | null = null,
	sceneLoading = false,
): void {
	if ( message.type === EGameLogicMsg.Input ) {
		input( message.event );
	}
	else if ( message.type === EGameLogicMsg.SetFrameUpdatesPaused ) {
		pause.SetPaused( message.paused );
	}
	else if ( message.type === EGameLogicMsg.AwaitPhysicsPause ) {
		pause.AwaitPhysics( message.token );
	}
	else if ( message.type === EGameLogicMsg.CaptureInspectorField ) {
		const { sceneId, sourceIndex, localEntityId, componentName, field, managed } = message.request;
		try {
			message.reply.postMessage( scenes.CaptureInspectorField(
				sceneId, sourceIndex, localEntityId, componentName, field, managed,
			) );
		} finally {
			message.reply.close();
		}
	}
	else if ( message.type === EGameLogicMsg.ApplyMethodBody ) {
		try {
			message.reply.postMessage( scenes.ApplyMethodBody(
				message.componentName, message.methodName, message.body,
			) );
		} finally {
			message.reply.close();
		}
	}
	else if ( message.type === EGameLogicMsg.ManagedHotReloadIdentity
		|| message.type === EGameLogicMsg.ApplyManagedHotReload ) {
		try {
			message.reply.postMessage( message.type === EGameLogicMsg.ManagedHotReloadIdentity
				? ManagedHotReloadIdentity( scripts )
				: ApplyManagedGameDelta( scripts, message.delta, sceneLoading ) );
		}
		finally {
			message.reply.close();
		}
	}
	else if ( message.type === EGameLogicMsg.CaptureAuthoredPoses ) {
		try {
			const snapshot = scenes.CaptureAuthoredPoses( message.expectedSceneId, message.membershipOnly, message.knownMembershipRevision );

			message.reply.postMessage( snapshot );
		} finally {
			message.reply.close();
		}
	}
}

export function DispatchUiMessage(
	message: FUiToGameLogicMessage, channels: Pick<CSChannelHub, "Receive">,
	scenes: Pick<CSSceneManager, "Load">,
	input: Pick<CSInputService, "CapturePlayerInput">,
): void {
	switch ( message.type ) {
		case EUiMsg.Channel:
			channels.Receive( message.batch );
			break;
		case EUiMsg.LoadScene:
			void scenes.Load( message.sceneId );
			break;
		case EUiMsg.SetCapture:
			input.CapturePlayerInput = message.enabled;
			break;
	}
}
