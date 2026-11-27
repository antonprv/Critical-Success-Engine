// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { FJsonValue, CSSettingsStorage } from "../Storage/SettingsStorage";

/**
 * Game settings the player changes in the pause menu. The engine's general ones
 * (touch controls, mouse sensitivity...) are always there; a game's own are
 * declared by the components that use them when their scene starts, and go with
 * the scene (the player's values stay). The player's values live in the
 * CSSettingsStorage (key "Settings"); the page shows the settings and sends
 * changes over the "settings" plugin channel.
 */

export type FSettingValue = boolean | number | string;

export interface FSettingDefinition {
	Key: string;
	Label: string;
	/**
	 * Where the settings screen lists it ("Controls", "Camera", a game's
	 * own...).
	 */
	Category: string;
	Kind: "Toggle" | "Number" | "Choice";
	Default: FSettingValue;
	/** Number: its range and step. */
	Min?: number;
	Max?: number;
	Step?: number;
	/** Choice: the options. */
	Choices?: string[];
}

export const SettingsChannel = "settings";

/** What the engine's own subsystems read. Multipliers start at 1. */
export const GeneralSettings: readonly FSettingDefinition[] = [
	{
		Key: "TouchControls",
		Label: "Touch controls",
		Category: "Controls",
		Kind: "Toggle",
		Default: false,
	},
	{
		Key: "MouseSensitivity",
		Label: "Mouse sensitivity",
		Category: "Controls",
		Kind: "Number",
		Default: 1,
		Min: 0.2,
		Max: 3,
		Step: 0.1,
	},
	{
		Key: "InvertLook",
		Label: "Invert looking up and down",
		Category: "Controls",
		Kind: "Toggle",
		Default: false,
	},
	{
		Key: "PadLookSpeed",
		Label: "Gamepad look speed",
		Category: "Controls",
		Kind: "Number",
		Default: 1,
		Min: 0.2,
		Max: 3,
		Step: 0.1,
	},
];

/** What a thread's channels offer (the engine's CSChannelHub). */
interface ISettingsChannels {
	Post( channel: string, payload: unknown ): void;
	On( channel: string, handler: ( payload: unknown ) => void ): () => void;
}

type FSettingsPageMessage = { op: "set"; key: string; value: FSettingValue; };

/** The storage key of the player's values. */
const StorageKey = "Settings";

/** A value that fits the definition, or undefined. */
function Fit( definition: FSettingDefinition, value: unknown ): FSettingValue
	| undefined {
	switch ( definition.Kind ) {
		case "Toggle":
			return typeof value === "boolean" ? value : undefined;
		case "Choice":
			return typeof value === "string"
				&& definition.Choices?.includes( value ) ? value : undefined;
		case "Number": {
			if ( typeof value !== "number" || !Number.isFinite( value ) ) {
				return undefined;
			}
			let fitted = FMath.Min(
				definition.Max ?? Infinity,
				FMath.Max( definition.Min ?? -Infinity, value ),
			);

			if ( definition.Step ) {
				const from = definition.Min ?? 0;
				fitted = FMath.Round(
					FMath.Round( ( fitted - from ) / definition.Step )
						* definition.Step
						* 1e6,
				) / 1e6 + from;
			}
			return fitted;
		}
	}
}

export class CSSettingsService {
	private readonly _definitions = new Map<string, FSettingDefinition>(
		GeneralSettings.map( ( d ) => [d.Key, d] ),
	);

	/**
	 * The player's values, also for settings not declared (yet): a game's own
	 * come back with its scene.
	 */
	private readonly _values = new Map<string, FSettingValue>();

	/**
	 * channels: to the page that shows the settings; storage: where the
	 * player's values live between sessions.
	 */
	public constructor(
		private readonly _channels?: ISettingsChannels,
		private readonly _storage?: CSSettingsStorage,
	) {
		const kept = _storage?.Get<FJsonValue>( StorageKey, {} );

		if ( kept && typeof kept === "object" && !Array.isArray( kept ) ) {
			for ( const [key, value] of Object.entries( kept ) ) {
				this._values.set( key, value as FSettingValue );
			}
		}
		_channels?.On(
			SettingsChannel,
			( payload ) => this.ReceiveInternal( payload as FSettingsPageMessage ),
		);
		this.TellInternal();
	}

	public get Definitions(): FSettingDefinition[] {
		return [...this._definitions.values()];
	}

	/** Every declared setting's current value. */
	public get Values(): Record<string, FSettingValue> {
		return Object.fromEntries(
			this.Definitions.map( ( d ) => [d.Key, this.Get( d.Key )!] ),
		);
	}

	/**
	 * A game's own setting (declared once, by the component that uses it);
	 * returns its current value.
	 */
	public Declare( definition: FSettingDefinition ): FSettingValue {
		if ( !this._definitions.has( definition.Key ) ) {
			this._definitions.set( definition.Key, definition );
			this.TellInternal();
		}
		return this.Get( definition.Key )!;
	}

	/** The scene went: its settings leave the list (their values stay). */
	public ClearScene(): void {
		for ( const key of [...this._definitions.keys()] ) {
			if ( !GeneralSettings.some( ( d ) => d.Key === key ) ) {
				this._definitions.delete( key );
			}
		}
		this.TellInternal();
	}

	/**
	 * A declared setting's value (the player's, else the default); undefined
	 * when nothing declares it.
	 */
	public Get( key: string ): FSettingValue | undefined {
		const definition = this._definitions.get( key );

		if ( !definition ) {
			return undefined;
		}
		return Fit( definition, this._values.get( key ) ) ?? definition.Default;
	}

	public Toggle( key: string ): boolean {
		return this.Get( key ) === true;
	}

	public Number( key: string ): number {
		const value = this.Get( key );

		return typeof value === "number" ? value : 0;
	}

	public Text( key: string ): string {
		const value = this.Get( key );

		return typeof value === "string" ? value : "";
	}

	/**
	 * Changes a value (kept within the setting's range, on its step, among its
	 * choices).
	 */
	public Set( key: string, value: FSettingValue ): void {
		const definition = this._definitions.get( key );

		if ( !definition ) {
			// not declared yet: kept for when it is
			this._values.set( key, value );
			return;
		}
		const fitted = Fit( definition, value );

		if ( fitted === undefined ) {
			return;
		}
		this._values.set( key, fitted );
		this._storage?.Set( StorageKey, Object.fromEntries( this._values ) );
		this.TellInternal();
	}

	private ReceiveInternal( message: FSettingsPageMessage ): void {
		if ( message.op === "set" ) {
			this.Set( message.key, message.value );
		}
	}

	/** The page shows what there is and its values. */
	private TellInternal(): void {
		this._channels?.Post(
			SettingsChannel,
			{
				op: "definitions",
				definitions: this.Definitions,
				values: this.Values,
			},
		);
	}
}

/** @deprecated Use FSettingValue. */
export type { FSettingValue as SettingValue };

/** @deprecated Use FSettingDefinition. */
export type { FSettingDefinition as SettingDefinition };

/** @deprecated Use CSSettingsService. */
export { CSSettingsService as SettingsService };
