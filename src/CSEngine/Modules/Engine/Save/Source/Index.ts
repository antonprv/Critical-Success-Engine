import type {
	FJsonValue,
	IStorageBackend,
} from "../../../../Core/Source/Engine/Storage/SettingsStorage.ts";
import type { StorageSubsystem } from "../../Storage/Source/Index.ts";

type Capture = () => FJsonValue | Promise<FJsonValue>;
const Version = 4;

export interface FSavePieceOptions {
	readonly version: number;
	/** Converts a stored value directly from its version to this version. */
	readonly migrate?: ( value: FJsonValue, fromVersion: number ) => FJsonValue;
}

export interface FSaveSummary {
	readonly id: string;
	readonly name: string;
	readonly savedAt: number | null;
	readonly preview: string | null;
	/** UTF-8 size of the serialized JSON record before backend encoding. */
	readonly sizeBytes: number;
}

function ParseSave( id: string, file: FJsonValue ) {
	if ( !Array.isArray( file ) ) {
		throw new Error( "Unsupported save record" );
	}
	let name = id;
	let savedAt: number | null = null;
	let preview: string | null = null;
	let rows: FJsonValue | undefined;
	if ( file[0] === 1 && file.length === 2 ) {
		rows = file[1];
	} else if ( ( ( file[0] === 2 || file[0] === 3 ) && file.length === 4
		|| file[0] === Version && file.length === 5
		&& ( file[4] === null || typeof file[4] === "string" ) )
		&& typeof file[1] === "string" && typeof file[2] === "number"
		&& Number.isSafeInteger( file[2] ) && file[2] >= 0 ) {
		[, name, savedAt, rows] = file;
		if ( file[0] === Version && typeof file[4] === "string" ) {
			preview = file[4];
		}
	} else {
		throw new Error( "Unsupported save record" );
	}
	if ( !Array.isArray( rows ) ) {
		throw new Error( "Invalid save pieces" );
	}
	const pieces = new Map<string, { value: FJsonValue; version: number; }>();
	const pieceLength = file[0] === 3 || file[0] === Version ? 3 : 2;
	for ( const piece of rows ) {
		if ( !Array.isArray( piece ) || piece.length !== pieceLength
			|| typeof piece[0] !== "string" || !piece[0].trim()
			|| pieces.has( piece[0] ) ) {
			throw new Error( "Invalid save piece" );
		}
		const version = piece.length === 3 ? piece[2] : 1;
		if ( typeof version !== "number" || !Number.isSafeInteger( version ) || version < 1 ) {
			throw new Error( "Invalid save piece version" );
		}

		// The validated row lengths include the value in both formats.
		pieces.set( piece[0], { value: piece[1] as FJsonValue, version } );
	}
	return { summary: { id, name, savedAt, preview }, pieces };
}

/** Collects registered pieces and persists each save with one storage write. */
export class SaveSubsystem {
	private readonly storage: Required<IStorageBackend>;
	private readonly captures = new Map<string, FSavePieceOptions & { capture: Capture; }>();
	private loaded = new Map<string, FJsonValue>();

	public constructor( storage: StorageSubsystem ) {
		this.storage = storage.Scope( "game-saves" );
	}

	public Register(
		key: string,
		capture: Capture,
		{ version, migrate }: FSavePieceOptions = { version: 1 },
	): () => void {
		if ( !key.trim() || this.captures.has( key ) ) {
			throw new Error( `Invalid or duplicate save piece key: ${ key }` );
		}
		if ( !Number.isSafeInteger( version ) || version < 1 ) {
			throw new Error( `Invalid version for save piece: ${ key }` );
		}
		const registered = migrate === undefined
			? { capture, version }
			: { capture, version, migrate };
		this.captures.set( key, registered );
		return () => {
			if ( this.captures.get( key ) === registered ) {
				this.captures.delete( key );
			}
		};
	}

	public async Save(
		id: string,
		name = id,
		/** Captures a frame as an image data URL. */
		capturePreview?: () => string | Promise<string>,
	): Promise<void> {
		const pieces = await Promise.all(
			Array.from( this.captures, async ( [key, { capture, version }] ) => (
				[key, structuredClone( await capture() ), version] as FJsonValue[]
			) ),
		);
		const preview = capturePreview ? await capturePreview() : null;
		await this.storage.Write( id, [Version, name, Date.now(), pieces, preview] );
	}

	/**
	 * Schedules captures sequentially. An orderly exit can call and await
	 * the returned function with true to commit a final checkpoint.
	 */
	public StartAutosave(
		id: string,
		intervalMs: number,
		onError: ( error: unknown ) => void,
	): ( saveOnExit?: boolean ) => Promise<void> {
		if ( !Number.isSafeInteger( intervalMs ) || intervalMs < 1
			|| intervalMs > 2_147_483_647 ) {
			throw new RangeError( "Invalid autosave interval" );
		}
		let active = true;
		let pending = Promise.resolve();
		let finalSave: Promise<void> | undefined;
		let timer = setTimeout( Tick, intervalMs );
		const save = this;

		function Tick(): void {
			pending = Run();
		}

		async function Run(): Promise<void> {
			try {
				await save.Save( id );
			} catch ( error ) {
				onError( error );
			} finally {
				if ( active ) {
					timer = setTimeout( Tick, intervalMs );
				}
			}
		}

		return ( saveOnExit = false ) => {
			active = false;
			clearTimeout( timer );
			if ( saveOnExit ) {
				finalSave ??= pending.then( () => save.Save( id ) ).catch( error => {
					finalSave = undefined;
					throw error;
				} );
			}
			return finalSave ?? pending;
		};
	}

	public async List(): Promise<FSaveSummary[]> {
		const entries = await this.storage.Load();
		return Object.entries( entries )
			.map( ( [id, file] ) => ( {
				...ParseSave( id, file ).summary,
				sizeBytes: new TextEncoder().encode( JSON.stringify( file ) ).length,
			} ) )
			.sort( ( a, b ) => ( b.savedAt ?? -1 ) - ( a.savedAt ?? -1 )
				|| a.id.localeCompare( b.id ) );
	}

	public async LoadLatest(): Promise<boolean> {
		const [latest] = await this.List();
		return latest ? this.Load( latest.id ) : false;
	}

	/** Removes the stored record. The current world remains loaded. */
	public async Delete( id: string ): Promise<void> {
		await this.storage.Remove( id );
	}

	/** Replaces the current set only after validating the complete record. */
	public async Load( id: string ): Promise<boolean> {
		const file = await this.storage.Read( id );
		if ( file === undefined ) {
			return false;
		}
		const loaded = new Map<string, FJsonValue>();
		for ( const [key, { value, version }] of ParseSave( id, file ).pieces ) {
			const registration = this.captures.get( key );
			if ( !registration || registration.version === version ) {
				loaded.set( key, value );
				continue;
			}
			if ( version > registration.version || !registration.migrate ) {
				throw new Error( `Unsupported version ${ version } for save piece: ${ key }` );
			}
			loaded.set( key, structuredClone( registration.migrate( value, version ) ) );
		}
		this.loaded = loaded;
		return true;
	}

	public Read( key: string ): FJsonValue | undefined {
		return structuredClone( this.loaded.get( key ) );
	}
}

/** Legacy constructor name. Same function as {@link SaveSubsystem}. */

/** @deprecated Use SaveSubsystem. */
export { SaveSubsystem as CSSaveSubsystem };

/** @deprecated Use FSavePieceOptions. */
export type { FSavePieceOptions as SavePieceOptions };
/** @deprecated Use FSaveSummary. */
export type { FSaveSummary as SaveSummary };
