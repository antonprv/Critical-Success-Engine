// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	EGameLogicMsg,
	EInputEvtType as InputEvt,
} from "../Common/CommonEnums";

export interface FInspectorFieldRequest {
	sceneId: string;
	sourceIndex: number;
	localEntityId: string;
	componentName: string;
	managed?: true;
	field: string;
}

export interface FManagedHotReloadDelta {
	ModuleVersionId: string;
	Metadata: string;
	Il: string;
	Pdb: string;
}

export type FManagedHotReloadResult = "applied" | "deferred" | "failed";

export type FInputEvent =
	| { kind: InputEvt.KeyDown; code: string; }
	| { kind: InputEvt.KeyUp; code: string; }
	| {
		kind: InputEvt.PointerMove;
		dx: number;
		/** Where on the game view, 0..1 (free cursor only). */
		dy: number; x?: number;
		y?: number;
	}
	| { kind: InputEvt.PointerDown; button: number; }
	| { kind: InputEvt.PointerUp; button: number; }
	| { kind: InputEvt.ReleaseAll; }
	| { kind: InputEvt.Wheel; dy: number; }
	| { kind: InputEvt.PointerLeave; }
	| { kind: InputEvt.Gamepad; buttons: number[]; axes: number[]; };

export type FMainToGameLogicMessage =
	| {
		type: EGameLogicMsg.Init;
		/**
		 * Where the game's files are (data/*.csedata sit there): the page's
		 * folder.
		 */
		baseUrl?: string;
		/** The scene to start in (the page's `?scene=`); null: the first. */
		startScene?: string | null;
		renderPort: MessagePort;
		/** The physics worker, if the build has the Physics module. */
		physicsPort?: MessagePort;
		/**
		 * The physics runs in another process (the desktop's native physics):
		 * what goes to it is copied, not transferred - Electron's ports between
		 * a page's worker and a utility process don't carry transferred
		 * buffers.
		 */
		physicsRemote?: boolean;
		/** The audio worker, if the build has the Audio module. */
		audioPort?: MessagePort;
		uiPort: MessagePort;
		/** The SDF worker (CSSdfClient's messages), if there is one. */
		sdfPort?: MessagePort;
	}
	| { type: EGameLogicMsg.Input; event: FInputEvent; }
	/** Controls frame-driven hooks only; physics must be stopped separately. */
	| { type: EGameLogicMsg.SetFrameUpdatesPaused; paused: boolean; }
	/** Use a new token each time; wait for its physics stop before freezing. */
	| { type: EGameLogicMsg.AwaitPhysicsPause; token: number; }
	| { type: EGameLogicMsg.CaptureAuthoredPoses; reply: MessagePort; expectedSceneId?: string; membershipOnly?: true; knownMembershipRevision?: string; }
	| { type: EGameLogicMsg.CaptureInspectorField; reply: MessagePort; request: FInspectorFieldRequest; }
	| { type: EGameLogicMsg.PrepareForExit; reply: MessagePort; }
	| { type: EGameLogicMsg.ManagedHotReloadIdentity; reply: MessagePort; }
	| { type: EGameLogicMsg.ApplyManagedHotReload; reply: MessagePort; delta: FManagedHotReloadDelta; }
	| {
		type: EGameLogicMsg.ApplyMethodBody;
		reply: MessagePort;
		componentName: string;
		methodName: string;
		body: string;
	};

export type FGameLogicToMainMessage =
	/** Sent when the first scene actually requires gameplay workers. */
	| { type: "gameplay-workers-needed"; sceneId: string; }
	/** Sent once the physics barrier and frame stop have completed. */
	| { type: "frame-pause-ready"; token: number; };

/** @deprecated Use FMainToGameLogicMessage. */
export type { FMainToGameLogicMessage as MainToGameLogicMessage };

/** @deprecated Use FGameLogicToMainMessage. */
export type { FGameLogicToMainMessage as GameLogicToMainMessage };

/** @deprecated Use FInputEvent. */
export type { FInputEvent as InputEvent };
