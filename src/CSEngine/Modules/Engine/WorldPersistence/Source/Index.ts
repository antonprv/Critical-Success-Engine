import {
	Decode,
	Encode,
} from "../../../Common/DataStream/Source/MessagePack.ts";
import type { FWorldEntityAddress } from "../../WorldData/Source/Index.ts";
import type {
	IWorldEntityPositionReader,
} from "../../WorldRuntime/Source/EntityAdapter.ts";
import type {
	FJsonValue,
	IStorageBackend,
} from "../../../../Core/Source/Engine/Storage/SettingsStorage.ts";

export interface FWorldPositionDelta extends FWorldEntityAddress {
	readonly position: readonly [number, number, number];
}

/** Map old content addresses to current ones, omitting removed entities. */
export type IWorldPositionAddressMigration = (
	address: Readonly<FWorldEntityAddress>,
) => Readonly<FWorldEntityAddress> | undefined;

const Kind = "cse-world-positions";
const Version = 1;

function AddressKey(
	{ locationId, instanceId, localEntityId }: FWorldEntityAddress,
) {
	return JSON.stringify( [locationId, instanceId, localEntityId] );
}

function IsId( value: unknown ): value is string {
	return typeof value === "string"
		&& value.length > 0
		&& value.trim() === value;
}

function ReadPositions(
	rows: readonly unknown[],
	migrateAddress?: IWorldPositionAddressMigration,
) {
	const positions = new Map<string, FWorldPositionDelta["position"]>();
	const sourceKeys = new Set<string>();

	for ( const row of rows ) {
		if ( !Array.isArray( row ) || row.length !== 4 ) {
			throw new Error( "Invalid world position row" );
		}
		const [locationId, instanceId, localEntityId, position] = row;

		if ( !IsId( locationId ) || !IsId( instanceId )
		|| !IsId( localEntityId )
			|| !Array.isArray( position ) || position.length !== 3
			|| ![position[0], position[1], position[2]].every(
				Number.isFinite,
			) ) {
			throw new Error( "Invalid world position row" );
		}
		const address = { locationId, instanceId, localEntityId };
		const sourceKey = AddressKey( address );

		if ( sourceKeys.has( sourceKey ) ) {
			throw new Error(
				`Duplicate world position address ${ sourceKey }`,
			);
		}
		sourceKeys.add( sourceKey );

		const target = migrateAddress ? migrateAddress( address ) : address;

		if ( target === undefined ) {
			continue;
		}
		if ( !IsId( target.locationId ) || !IsId( target.instanceId )
			|| !IsId( target.localEntityId ) ) {
			throw new Error( "Invalid migrated world position address" );
		}
		const key = AddressKey( target );

		if ( positions.has( key ) ) {
			throw new Error(
				`Duplicate migrated world position address ${ key }`,
			);
		}
		positions.set(
			key,
			Object.freeze( [position[0], position[1], position[2]] ),
		);
	}

	return positions;
}

/** Encode scene-local Blender positions for a save file. */
export function WriteWorldPositionSave(
	deltas: readonly FWorldPositionDelta[],
): Uint8Array {
	const rows = deltas.map(
		( { locationId, instanceId, localEntityId, position } ) => (
			[locationId, instanceId, localEntityId, position]
		),
	);
	ReadPositions( rows );

	return Encode( [Kind, Version, rows] );
}

/**
 * Decode once on load; the returned reader is ready for instance activation.
 */
export function ReadWorldPositionSave(
	bytes: Uint8Array,
	migrateAddress?: IWorldPositionAddressMigration,
): IWorldEntityPositionReader {
	const file = Decode( bytes );

	if ( !Array.isArray( file ) || file.length !== 3 || file[0] !== Kind
		|| file[1] !== Version || !Array.isArray( file[2] ) ) {
		throw new Error( "Unsupported world position save" );
	}
	const positions = ReadPositions( file[2], migrateAddress );

	return address => positions.get( AddressKey( address ) );
}

/** Persists a world-position snapshot through the project's storage backend. */
export class CSWorldPositionStore {
	public constructor(
		private readonly backend: Pick<IStorageBackend, "Load" | "Read" | "Write">,
		private readonly key: string,
	) {}

	public async Save( deltas: readonly FWorldPositionDelta[] ): Promise<void> {
		await this.backend.Write(
			this.key, Array.from( WriteWorldPositionSave( deltas ) ),
		);
	}

	public async Load(
		migrateAddress?: IWorldPositionAddressMigration,
	): Promise<IWorldEntityPositionReader> {
		const bytes = this.backend.Read
			? await this.backend.Read( this.key )
			: await this.ReadFromEntriesInternal();
		if ( bytes === undefined ) {
			return () => undefined;
		}

		if ( !Array.isArray( bytes ) || !bytes.every( ( byte ) => (
			typeof byte === "number" && Number.isInteger( byte )
			&& byte >= 0 && byte <= 255
		) ) ) {
			throw new Error( "Invalid stored world position save" );
		}
		return ReadWorldPositionSave(
			Uint8Array.from( bytes as number[] ), migrateAddress,
		);
	}

	private async ReadFromEntriesInternal(): Promise<FJsonValue | undefined> {
		const entries = await this.backend.Load();
		return Object.hasOwn( entries, this.key ) ? entries[this.key] : undefined;
	}
}

/** Legacy constructor name. Same function as {@link CSWorldPositionStore}. */
export { CSWorldPositionStore as WorldPositionStore };

/** @deprecated Use FWorldPositionDelta. */
export type { FWorldPositionDelta as WorldPositionDelta };

/** @deprecated Use IWorldPositionAddressMigration. */
export type { IWorldPositionAddressMigration as WorldPositionAddressMigration };
