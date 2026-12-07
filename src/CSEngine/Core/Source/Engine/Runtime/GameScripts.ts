// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { TContract } from "@cse/di";
import {
	ImplementsContract, EScriptLogLevel,
	type IScriptBackend, type IScriptHostWorld, type CSScriptRuntime,
} from "@cse/scripting";
import { Part as CSharpPart } from "virtual:cse/part/CSharpGameLogic";
import { CSLogger } from "../../Logging/Logger";
import { ELogType } from "../../Logging/LogType";
import type { IEngineContext } from "../Core/EngineContext";
import { MissingModuleMessage } from "../Modules/MissingModule";

/** Boots the .NET runtime of the project's C# scripts (when it has some). */
export type FScriptsLoader = () => Promise<IScriptBackend>;

/**
 * Boots the project's C# scripts. Non-fatal: without them the C#
 * components report themselves and the rest of the game runs.
 */
export async function StartGameScripts(
	load: FScriptsLoader,
	context: IEngineContext,
	install: ( runtime: CSScriptRuntime ) => void,
): Promise<void> {
	try {
		if ( !CSharpPart ) {
			throw new Error( MissingModuleMessage(
				"CSharpScripting",
				"Running C# components",
			) );
		}
		const backend = await load();

		const scripts = new CSharpPart.Runtime(
			backend,
			context.Stream,
			ScriptWorld( context, backend.CoordinateVersion ?? 1 ),
		);
		install( scripts );
		scripts.Bridge.Resolver = ( contract, entity ) => ImplementationFor(
			context, contract, entity,
		);
		CSLogger.LogInfo(
			`[GameLogicRuntime] C# components: ${
				scripts.Names.filter( ( n ) => !n.includes( "." ) )
					.join( ", " ) || "none"
			}`,
		);
	} catch ( error ) {
		CSLogger.LogException(
			error,
			"[GameLogicRuntime] the C# scripts failed to load:",
		);
		context.Ui.Toast(
			"C# scripts failed to load - their components don't run "
				+ "(see the log).",
		);
	}
}

/**
 * What answers C#'s call of a contract: a component of the entity marked
 * @Implements( contract ), else the current container's binding.
 */
function ImplementationFor(
	context: IEngineContext,
	contract: TContract<unknown>,
	entity: number,
): object | null {
	for ( const component of context.World.Get( entity )?.Components ?? [] ) {
		if ( ImplementsContract( component, contract ) ) {
			return component;
		}
	}
	return context.Container!.TryResolve( contract ) as object | null;
}

/** What the C# components reach of this world. */
function ScriptWorld(
	{ World: world, Ui: ui }: IEngineContext, version: 1 | 2,
): IScriptHostWorld {
	const basis = version === 2 ? "Transform" : "LegacyTransform";

	return {
		ReadTransform: ( id, out, offset ) => {
			const entity = world.Get( id );

			if ( !entity || entity.IsDestroyed ) {
				return false;
			}
			const { Position: p, Rotation: q } = entity[basis];
			out[offset] = p.X;
			out[offset + 1] = p.Y;
			out[offset + 2] = p.Z;
			out[offset + 3] = q.X;
			out[offset + 4] = q.Y;
			out[offset + 5] = q.Z;
			out[offset + 6] = q.W;
			return true;
		},
		WriteTransform: ( id, pose, offset ) => {
			const transform = world.Get( id )?.[basis];

			if ( !transform ) {
				return;
			}
			transform.Position.X = pose[offset]!;
			transform.Position.Y = pose[offset + 1]!;
			transform.Position.Z = pose[offset + 2]!;
			transform.Rotation.X = pose[offset + 3]!;
			transform.Rotation.Y = pose[offset + 4]!;
			transform.Rotation.Z = pose[offset + 5]!;
			transform.Rotation.W = pose[offset + 6]!;
		},
		DestroyEntity: ( id ) => world.Get( id )?.Destroy(),
		Toast: ( text ) => ui.Toast( text ),
		SetHud: ( key, text ) => ui.SetHud( key, text ),
		Log: ( level, text, metadata ) => {
			const severity = level === EScriptLogLevel.Error
				? ELogType.Error : level === EScriptLogLevel.Warning
					? ELogType.Warning : ELogType.Info;
			CSLogger.LogManaged( severity, `[C#] ${ text }`, metadata );
		},
		ComponentFailed: ( component, message, metadata ) => (
			CSLogger.LogManaged(
				ELogType.Error, `[C#] ${ component }: ${ message }`, metadata,
			)
		),
	};
}

/** @deprecated Use FScriptsLoader. */
export type { FScriptsLoader as ScriptsLoader };
