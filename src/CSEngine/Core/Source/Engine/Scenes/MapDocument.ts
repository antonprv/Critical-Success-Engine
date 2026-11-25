import { Decode, Encode } from "@cse/datastream";
import type { EntityManifest, SceneManifest } from "../Core/EntityManifest";

export interface FMapComponent {
	readonly type: string;
	readonly props: Readonly<Record<string, unknown>>;
	readonly coordinateVersion?: 1 | 2;
}

export type FMapEntity = Omit<EntityManifest, "localEntityId" | "components">
	& {
		readonly localEntityId: string;
		readonly components: readonly FMapComponent[];
	};

export type FMapDocument = Omit<SceneManifest, "installer" | "entities"> & {
	readonly version: 1;
	readonly entities: readonly FMapEntity[];
};

function IsRecord( value: unknown ): value is Record<string, unknown> {
	return typeof value === "object" && value !== null
	&& !Array.isArray( value )
		&& Object.getPrototypeOf( value ) === Object.prototype;
}

function IsName( value: unknown ): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function IsBasis( value: unknown ): boolean {
	return value === undefined || value === 1 || value === 2;
}

function IsVector( value: unknown, length: number ): boolean {
	return value === undefined || ( Array.isArray( value )
	&& value.length === length
		&& value.every( Number.isFinite ) );
}

function IsJsonValue( value: unknown ): boolean {
	if ( value === null
		|| typeof value === "string"
		|| typeof value === "boolean" ) {
		return true;
	}
	if ( typeof value === "number" ) {
		return Number.isFinite( value );
	}
	if ( Array.isArray( value ) ) {
		return value.every( IsJsonValue );
	}
	return IsRecord( value ) && Object.entries( value )
		.every( ( [key, item] ) => key !== "__proto__" && IsJsonValue( item ),
		);
}

function ValidateMap( value: unknown ): FMapDocument {
	if ( !IsRecord( value ) || value.version !== 1 || !IsName( value.id )
		|| !IsName( value.name ) || typeof value.description !== "string"
		|| !IsBasis( value.coordinateVersion )
		|| !Array.isArray( value.entities )
		|| !IsVector( value.gravity, 3 ) || !IsVector( value.clearColor, 3 )
		|| ( value.input !== undefined && !IsName( value.input ) )
		|| ( value.cursor !== undefined
			&& value.cursor !== "locked"
			&& value.cursor !== "free" )
		|| !IsJsonValue( value ) ) {
		throw new TypeError( "Invalid entity map header" );
	}

	const ids = new Set<string>();

	for ( const entity of value.entities as unknown[] ) {
		if ( !IsRecord( entity ) || !IsName( entity.localEntityId )
			|| !IsName( entity.name ) || !Array.isArray( entity.components )
			|| !IsBasis( entity.coordinateVersion )
			|| !IsVector( entity.position, 3 )
			|| !IsVector( entity.rotation, 4 )
			|| ( entity.tags !== undefined
				&& ( !Array.isArray( entity.tags )
					|| !entity.tags.every( IsName ) ) ) ) {
			throw new TypeError( "Invalid entity map record" );
		}
		if ( ids.has( entity.localEntityId ) ) {
			throw new TypeError(
				`Duplicate map entity ID "${ entity.localEntityId }"`,
			);
		}
		ids.add( entity.localEntityId );
		for ( const component of entity.components as unknown[] ) {
			if ( !IsRecord( component ) || !IsName( component.type )
				|| !IsRecord( component.props )
				|| !IsBasis( component.coordinateVersion ) ) {
				throw new TypeError(
					"Invalid component on map entity "
						+ `"${ entity.localEntityId }"`,
				);
			}
		}
	}
	return value as unknown as FMapDocument;
}

/** Reads editable JSON without evaluating project code. */
export function ReadMapDocument( text: string ): FMapDocument {
	return ValidateMap( JSON.parse( text ) );
}

/** Compiles the editable entity document into the file used by game builds. */
export function CompileMapDocument( text: string ): Uint8Array {
	return Encode( ReadMapDocument( text ) );
}

/**
 * Reads a compiled entity map and checks its schema before it reaches the ECS.
 */
export function ReadCompiledMapDocument( bytes: Uint8Array ): FMapDocument {
	return ValidateMap( Decode( bytes ) );
}
