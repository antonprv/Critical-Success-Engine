import type {
	IStorageBackend,
} from "../../../../Core/Source/Engine/Storage/SettingsStorage.ts";

/** Sections of a project database with distinct key spaces. */
export class StorageSubsystem {
	public constructor( private readonly backend: IStorageBackend ) {}

	public Scope( namespace: string ): Required<IStorageBackend> {
		const backend = this.backend;
		const prefix = `cse-storage:${ JSON.stringify( namespace ) }:`;
		return {
			Name: backend.Name,
			async Load() {
				const entries = await backend.Load();
				return Object.fromEntries(
					Object.entries( entries )
						.filter( ( [key] ) => key.startsWith( prefix ) )
						.map( ( [key, value] ) => [key.slice( prefix.length ), value] ),
				);
			},
			async Read( key ) {
				const address = prefix + key;
				if ( backend.Read ) {
					return backend.Read( address );
				}
				const entries = await backend.Load();
				return Object.hasOwn( entries, address ) ? entries[address] : undefined;
			},
			Write: ( key, value ) => backend.Write( prefix + key, value ),
			Remove: ( key ) => backend.Remove( prefix + key ),
		};
	}
}

/** Legacy constructor name. Same function as {@link StorageSubsystem}. */

/** @deprecated Use StorageSubsystem. */
export { StorageSubsystem as CSStorageSubsystem };
