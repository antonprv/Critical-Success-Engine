import type { FEntityManifest, FSceneManifest } from "../Core/EntityManifest.ts";

export interface FMapComponent {
	readonly type: string;
	readonly props: Readonly<Record<string, unknown>>;
	readonly coordinateVersion?: 1 | 2;
}

export type FMapEntity = Omit<FEntityManifest, "localEntityId" | "components">
	& {
		readonly localEntityId: string;
		readonly components: readonly FMapComponent[];
	};

export type FMapDocument = Omit<FSceneManifest, "installer" | "entities"> & {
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

function IsPositiveScale( value: unknown ): boolean {
	return value === undefined || ( Array.isArray( value )
		&& value.length === 3
		&& value.every( ( item ) => typeof item === "number"
			&& Number.isFinite( item ) && item > 0 ) );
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

export function ValidateMapDocument( value: unknown ): FMapDocument {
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
	let bLegacyMesh = false;

	for ( const entity of value.entities as unknown[] ) {
		if ( !IsRecord( entity ) || !IsName( entity.localEntityId )
			|| !IsName( entity.name ) || !Array.isArray( entity.components )
			|| !IsBasis( entity.coordinateVersion )
			|| ( entity.hasTransform !== undefined
				&& typeof entity.hasTransform !== "boolean" )
			|| ( entity.hasTransform === false
				&& ( entity.position !== undefined
					|| entity.rotation !== undefined
					|| entity.scale !== undefined ) )
			|| !IsVector( entity.position, 3 )
			|| !IsVector( entity.rotation, 4 )
			|| !IsPositiveScale( entity.scale )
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
			bLegacyMesh ||= component.type === "CMesh";
		}
	}
	const map = value as unknown as FMapDocument;

	if ( !bLegacyMesh ) {
		return map;
	}

	return {
		...map,
		entities: map.entities.map( ( entity ) => ( {
			...entity,
			components: entity.components.map( ( component ) => (
				component.type === "CMesh"
					? {
						...component, type: "MeshRenderer",
						props: { Preset: "Box", ...component.props },
					}
					: component
			) ),
		} ) ),
	};
}

/** Reads editable JSON without evaluating project code. */
export function ReadMapDocument( text: string ): FMapDocument {
	return ValidateMapDocument( JSON.parse( text ) );
}
