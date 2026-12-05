// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * Compiler-derived metadata, never a runtime constructor or evaluated script.
 */
export interface FScriptEnumField {
	Name: string;
	Choices: readonly { Name: string; Value: string | number }[];
	Default?: string | number;
}

/** Finite inclusive bounds for a script numeric Inspector control. */
export interface FScriptSliderBounds {
	Minimum: number;
	Maximum: number;
}

/** One instance field selected by a canonical Expose decorator. */
export interface FScriptExposedField {
	Name: string;
	ExposedName?: string;
	Slider?: FScriptSliderBounds;
	DisplayHint?: "Vector2" | "Vector3";
}

export interface FScriptVectorDefault {
	Name: string;
	Axes: { X: number; Y: number; Z?: number; };
}

export interface FScriptCatalogEntry {
	Name: string;
	File: string;
	Export: string;
	Module: string;
	Text: string;
	Path?: string;
	DisplayName?: string;
	ScriptAliases?: string[];
	bRequiresTransform?: false;
	bOwnsPhysicsBody?: true;
	bAuthoredCollisionBody?: true;
	EnumFields?: readonly FScriptEnumField[];
	VectorFields?: readonly string[];
	Vector2Fields?: readonly string[];
	VectorDefaults?: readonly FScriptVectorDefault[];
	ExposedFields?: readonly FScriptExposedField[];
	RenderOwnership?: "Mesh Renderer" | "Material";
}

/**
 * Entries always describe the last successful revision, even during failure.
 */
export interface FScriptCatalogSnapshot {
	state: "building" | "ready" | "failed";
	revision: number;
	completed: number;
	successful: number;
	error: string | null;
	entries: readonly FScriptCatalogEntry[];
}

export interface FManagedComponentSourceLocation {
	File: string;
	Line: number;
	Column: number;
}

export interface FManagedCollectionShape {
	Kind: "list" | "dictionary";
	ElementType: "System.Boolean" | "System.String" | "System.Int32" | "System.Double";
}

type FManagedCollectionScalar = boolean | string | number;
export type FManagedCollectionDefault = FManagedCollectionScalar[]
	| Record<string, FManagedCollectionScalar>;

export interface FManagedObjectMember {
	Name: string;
	Type: string;
	EnumNames?: string[];
	Collection?: FManagedCollectionShape;
	ObjectMembers?: FManagedObjectMember[];
}

export function IsManagedObjectMembers( value: unknown, depth = 0 ): value is FManagedObjectMember[] {
	if ( depth >= 4 || !Array.isArray( value ) || value.length === 0 || value.length > 64 ) {
		return false;
	}
	const names = new Set<string>();
	for ( const member of value ) {
		if ( !member || typeof member !== "object"
			|| typeof member.Name !== "string" || !member.Name || member.Name.length > 512
			|| names.has( member.Name )
			|| typeof member.Type !== "string" || !member.Type || member.Type.length > 1024
			|| Object.keys( member ).some( key => !["Name", "Type", "EnumNames", "Collection", "ObjectMembers"].includes( key ) ) ) {
			return false;
		}
		const shapes = [member.EnumNames, member.Collection, member.ObjectMembers]
			.filter( shape => shape !== undefined );
		if ( shapes.length > 1
			|| ( member.EnumNames !== undefined && !IsManagedEnumNames( member.EnumNames ) )
			|| ( member.Collection !== undefined && !IsManagedCollectionShape( member.Collection, member.Type ) )
			|| ( member.ObjectMembers !== undefined && !IsManagedObjectMembers( member.ObjectMembers, depth + 1 ) )
			|| ( shapes.length === 0 && !["System.Boolean", "System.String", "System.Int32", "System.Single", "System.Double"].includes( member.Type ) ) ) {
			return false;
		}
		names.add( member.Name );
	}
	return true;
}

export interface FManagedComponentMember {
	ObjectMembers?: FManagedObjectMember[];
	Name: string;
	DeclaringType: string;
	Type: string;
	Kind: "field" | "property";
	Writable: boolean;
	Exposed: boolean;
	DisplayName: string | null;
	EnumNames?: readonly string[];
	EnumDefault?: string;
	Collection?: FManagedCollectionShape;
	CollectionDefault?: FManagedCollectionDefault;
	VectorDefault?: Record<string, number>;
	Slider?: FManagedSliderBounds;
	DisplayHint?: TManagedDisplayHint;
}

export type TManagedDisplayHint = "Vector2" | "Vector3";

export function IsManagedDisplayHint( value: unknown ): value is TManagedDisplayHint {
	return value === "Vector2" || value === "Vector3";
}

export interface FManagedSliderBounds {
	Minimum: number;
	Maximum: number;
	Default?: number;
}

export function CopyManagedSliderBounds( value: unknown, type: string ): FManagedSliderBounds | undefined {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) {
		return undefined;
	}
	const { Minimum, Maximum, Default } = value as Partial<FManagedSliderBounds>;

	if ( typeof Minimum !== "number" || typeof Maximum !== "number"
		|| Minimum >= Maximum || !Number.isFinite( Maximum - Minimum ) ) {
		return undefined;
	}
	if ( type === "System.Int32" ) {
		if ( !Number.isInteger( Minimum ) || !Number.isInteger( Maximum )
			|| Minimum < -2147483648 || Maximum > 2147483647 ) {
			return undefined;
		}
	} else if ( type === "System.Single" ) {
		const singleMax = Math.fround( 3.4028234663852886e38 );

		if ( Minimum < -singleMax || Maximum > singleMax
			|| Math.fround( Minimum ) >= Math.fround( Maximum ) ) {
			return undefined;
		}
	} else if ( type !== "System.Double" ) {
		return undefined;
	}
	if ( Default === undefined ) {
		return { Minimum, Maximum };
	}
	if ( typeof Default !== "number" || !Number.isFinite( Default )
		|| ( type === "System.Int32" && ( !Number.isInteger( Default ) || Default < -2147483648 || Default > 2147483647 ) )
		|| ( type === "System.Single" && Math.abs( Default ) > 3.4028234663852886e38 ) ) {
		return undefined;
	}
	return { Minimum, Maximum, Default };
}

export function ManagedVectorAxes( type: string ): readonly string[] | undefined {
	if ( type === "System.Numerics.Vector2" ) {
		return ["X", "Y"];
	}
	return type === "System.Numerics.Vector3" ? ["X", "Y", "Z"] : undefined;
}

export function CopyManagedVectorDefault( value: unknown, type: string ): Record<string, number> | undefined {
	const axes = ManagedVectorAxes( type );

	if ( !axes || !value || typeof value !== "object" || Array.isArray( value )
		|| Object.keys( value ).length !== axes.length ) {
		return undefined;
	}
	const result: Record<string, number> = {};

	for ( const axis of axes ) {
		const coordinate = Object.getOwnPropertyDescriptor( value, axis )?.value;

		if ( typeof coordinate !== "number" || !Number.isFinite( Math.fround( coordinate ) ) ) {
			return undefined;
		}
		result[axis] = coordinate;
	}
	return result;
}

/** Copies a parsed catalog default within the managed Inspector snapshot budget. */
export function CopyManagedCollectionDefault(
	value: unknown, shape: FManagedCollectionShape,
): FManagedCollectionDefault | undefined {
	if ( !value || typeof value !== "object"
		|| Array.isArray( value ) !== ( shape.Kind === "list" ) ) {
		return undefined;
	}
	const entries: [string, unknown][] = Object.entries( value );

	if ( entries.length > 255 || ( Array.isArray( value ) && value.length !== entries.length ) ) {
		return undefined;
	}
	let text = 16384;
	const validated: [string, FManagedCollectionScalar][] = [];

	for ( const [key, item] of entries ) {
		if ( shape.Kind === "dictionary" && ( key.length > 4096 || ( text -= key.length ) < 0 ) ) {
			return undefined;
		}
		const valid = shape.ElementType === "System.String"
			? typeof item === "string" && item.length <= 4096 && ( text -= item.length ) >= 0
			: shape.ElementType === "System.Boolean"
				? typeof item === "boolean"
				: typeof item === "number" && Number.isFinite( item )
					&& ( shape.ElementType === "System.Double"
						|| ( Number.isInteger( item ) && item >= -2147483648 && item <= 2147483647 ) );

		if ( !valid ) {
			return undefined;
		}
		validated.push( [key, item as FManagedCollectionScalar] );
	}
	return shape.Kind === "list"
		? validated.map( ( [, item] ) => item )
		: Object.fromEntries( validated );
}

export function IsManagedCollectionShape(
	value: unknown, type: string,
): value is FManagedCollectionShape {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) {
		return false;
	}
	const { Kind, ElementType } = value as Partial<FManagedCollectionShape>;

	if ( ElementType !== "System.Boolean" && ElementType !== "System.String"
		&& ElementType !== "System.Int32" && ElementType !== "System.Double" ) {
		return false;
	}

	if ( Kind === "dictionary" ) {
		return type === "System.Collections.Generic.Dictionary`2[System.String,"
			+ ElementType + "]";
	}

	return Kind === "list" && ( type === ElementType + "[]"
		|| type === "System.Collections.Generic.List`1[" + ElementType + "]" );
}

export function IsManagedEnumNames( value: unknown ): value is string[] {
	return Array.isArray( value ) && value.length <= 4096
		&& value.every( name => typeof name === "string" && name.length > 0 && name.length <= 512
			&& name.trim() === name && !/[\u0000-\u001f\u007f]/.test( name ) )
		&& new Set( value ).size === value.length;
}

export interface FManagedComponentDeclaration {
	Name: string;
	FullName: string;
	DisplayName: string | null;
	ScriptAliases: readonly string[];
	Members: readonly FManagedComponentMember[];
	SourceLocations: readonly FManagedComponentSourceLocation[];
}

/** Metadata for the current compiled C# game assembly, never imported as JS. */
export interface FManagedComponentCatalog {
	AssemblyName: string;
	ModuleVersionId: string;
	Components: readonly FManagedComponentDeclaration[];
}

/**
 * The last successful managed catalog remains available during a later failure.
 */
export interface FManagedComponentCatalogSnapshot {
	state: "absent" | "building" | "ready" | "failed";
	revision: number;
	completed: number;
	successful: number;
	error: string | null;
	catalog: FManagedComponentCatalog | null;
}

/**
 * One Vite endpoint transports both languages without conflating their loaders.
 */
export interface FProjectScriptCatalogSnapshot {
	status: FScriptCatalogSnapshot;
	managed: FManagedComponentCatalogSnapshot;
}

/** Revision numbers restart with the owning dev server generation. */
export interface FGameScriptCatalogSnapshot
	extends FProjectScriptCatalogSnapshot {
	server: number;
}
