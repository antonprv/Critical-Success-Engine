import type {
	JsonValue,
	StorageBackend,
} from "../../../../Core/Source/Engine/Storage/SettingsStorage.ts";
import type { StorageSubsystem } from "../../Storage/Source/Index.ts";

type Capture = () => JsonValue | Promise<JsonValue>;
const Version = 1;

/** Collects registered pieces and persists each save with one storage write. */
export class SaveSubsystem {
	private readonly storage: Required<StorageBackend>;
	private readonly captures = new Map<string, Capture>();
	private loaded = new Map<string, JsonValue>();

	public constructor( storage: StorageSubsystem ) {
		this.storage = storage.Scope( "game-saves" );
	}

	public Register( key: string, capture: Capture ): () => void {
		if ( !key.trim() || this.captures.has( key ) ) {
			throw new Error( `Invalid or duplicate save piece key: ${ key }` );
		}
		const registered = () => capture();
		this.captures.set( key, registered );
		return () => {
			if ( this.captures.get( key ) === registered ) {
				this.captures.delete( key );
			}
		};
	}

	public async Save( id: string ): Promise<void> {
		const pieces = await Promise.all(
			Array.from( this.captures, async ( [key, capture] ) => (
				[key, structuredClone( await capture() )] as JsonValue[]
			) ),
		);
		await this.storage.Write( id, [Version, pieces] );
	}

	/** Replaces the current set only after validating the complete record. */
	public async Load( id: string ): Promise<boolean> {
		const file = await this.storage.Read( id );
		if ( file === undefined ) {
			return false;
		}
		if ( !Array.isArray( file ) || file.length !== 2 || file[0] !== Version
			|| !Array.isArray( file[1] ) ) {
			throw new Error( "Unsupported save record" );
		}
		const pieces = new Map<string, JsonValue>();
		for ( const piece of file[1] ) {
			if ( !Array.isArray( piece ) || piece.length !== 2
				|| typeof piece[0] !== "string" || !piece[0].trim()
				|| pieces.has( piece[0] ) ) {
				throw new Error( "Invalid save piece" );
			}
			pieces.set( piece[0], piece[1] );
		}
		this.loaded = pieces;
		return true;
	}

	public Read( key: string ): JsonValue | undefined {
		return structuredClone( this.loaded.get( key ) );
	}
}
