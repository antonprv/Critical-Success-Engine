// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSSettingsStorage } from "../Storage/SettingsStorage";
import type { CSInputService } from "../Services/InputService";
import {
	TouchKindOf,
	type FActionBinding,
	type FBindingSlot,
	type CSInputSystem,
	type FTouchKind,
} from "./InputActions";

/**
 * The game side of the controls screen: on the "input" plugin channel it tells
 * the page the manifest in use, its action maps and their bindings, and applies
 * the player's rebinding - kept at once in the CSSettingsStorage (key "Input").
 */

export const InputChannel = "input";

type FInputBindingsMessage =
	| { op: "request"; }
	| {
		op: "rebind";
		map: string;
		action: string;
		slot: FBindingSlot;
		code: string;
	}
	| { op: "reset"; map?: string; action?: string; }
	| { op: "touch"; action: string; value: number; }
	| { op: "touch-layout"; layout: FTouchLayout; };

/**
 * Where the player put the touch controls: each one's middle, as shares of the
 * screen, by its key.
 */
export type FTouchLayout = Record<string, { X: number; Y: number; }>;

/** What the page lists: every action of every map of the manifest in use. */
export interface FBindingsSnapshot {
	op: "bindings";
	manifest: string | null;
	activeMap: string | null;
	/** The player's touch layout for this manifest ({} : the defaults). */
	touchLayout: FTouchLayout;
	maps: {
		Name: string;
		Actions: {
			Name: string;
			Label: string;
			Category: string;
			Touch: FTouchKind;
			Binding: FActionBinding;
		}[];
	}[];
}

interface IInputBindingChannels {
	Post( channel: string, payload: unknown ): void;
	On( channel: string, handler: ( payload: unknown ) => void ): () => void;
}

export class CSInputBindings {
	private readonly _system: CSInputSystem;

	public constructor(
		private readonly _input: CSInputService,
		private readonly _storage: CSSettingsStorage,
		private readonly _channels: IInputBindingChannels,
	) {
		this._system = _input.System;
		_channels.On(
			InputChannel,
			( payload ) => this.ReceiveInternal( payload as FInputBindingsMessage ),
		);
	}

	private ReceiveInternal( message: FInputBindingsMessage ): void {
		try {
			switch ( message.op ) {
				case "request":
					break;
				case "touch-layout": {
					const id = this._system.ActiveManifest;

					if ( id === null ) {
						return;
					}
					this._storage.Set(
						"TouchLayout",
						{ ...this.LayoutsInternal(), [id]: message.layout } as never,
					);
					break;
				}
				case "touch":
					// The touch scheme presses an action (a stick sends many of
					// these: nothing is sent back).
					this._input.SetTouch( message.action, message.value );
					return;
				case "rebind":
					this.MapInternal( message.map )
						.Rebind( message.action, message.slot, message.code );
					this.KeepInternal();
					break;
				case "reset":
					this.ResetInternal( message.map, message.action );
					this.KeepInternal();
					break;
				default:
					return;
			}
			this._channels.Post( InputChannel, this.SnapshotInternal() );
		} catch ( error ) {
			this._channels.Post(
				InputChannel,
				{ op: "error", message: ( error as Error ).message },
			);
		}
	}

	private MapInternal( name: string ) {
		return this._system.MapOf( this._system.ActiveManifest!, name );
	}

	/** One action of one map, or every map of the manifest in use. */
	private ResetInternal( map?: string, action?: string ): void {
		const manifest = this._system.ManifestOf(
			this._system.ActiveManifest!,
		)!;

		for ( const definition of manifest.ActionMaps ) {
			if ( map === undefined || definition.Name === map ) {
				this.MapInternal( definition.Name ).Reset( action );
			}
		}
	}

	/** Every manifest's touch layout as kept (a broken entry reads as none). */
	private LayoutsInternal(): Record<string, FTouchLayout> {
		const kept: unknown = this._storage.Get( "TouchLayout", {} );

		return typeof kept === "object"
			&& kept !== null
			&& !Array.isArray( kept )
			? kept as Record<string, FTouchLayout>
			: {};
	}

	private KeepInternal(): void {
		this._storage.Set( "Input", this._system.Save() as never );
	}

	private SnapshotInternal(): FBindingsSnapshot {
		const id = this._system.ActiveManifest;
		const manifest = id === null
			? undefined
			: this._system.ManifestOf( id );

		return {
			op: "bindings", manifest: id, activeMap: this._system.ActiveMap,
			touchLayout: ( id === null ? undefined : this.LayoutsInternal()[id] ) ?? {},
			maps: ( manifest?.ActionMaps ?? [] ).map( ( definition ) => ( {
				Name: definition.Name,
				Actions: definition.Actions.map( ( action ) => ( {
					Name: action.Name, Label: action.Label,
					Category: action.Category, Touch: TouchKindOf( action ),
					Binding: this.MapInternal( definition.Name )
						.Binding( action.Name )!,
				} ) ),
			} ) ),
		};
	}
}

/** @deprecated Use FTouchLayout. */
export type { FTouchLayout as TouchLayout };

/** @deprecated Use FBindingsSnapshot. */
export type { FBindingsSnapshot as BindingsSnapshot };

/** @deprecated Use CSInputBindings. */
export { CSInputBindings as InputBindings };
