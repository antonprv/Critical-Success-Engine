// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CComponent, TComponentConstructor } from "./Component.ts";

type TComponentClass = abstract new ( ...args: never[] ) => CComponent;

const DisplayNames = new WeakMap<TComponentClass, string>();

/** Marks an instance field for static Inspector discovery. */
export function Expose( _target: object, _key: string | symbol ): void {
	// Inspector metadata is read from source by the compiler catalog.
}

/** Marks an Inspector field with a stable authored name. */
export function ExposeAs( name: string ): typeof Expose {
	if ( !name.trim() ) {
		throw new TypeError( "An exposed field name must be nonempty." );
	}
	return Expose;
}

/** Selects a bounded numeric Inspector control. Discovery ignores unsafe ranges. */
export function InspectorSlider(
	minimum: number, maximum: number,
): typeof Expose {
	if ( typeof minimum !== "number" || typeof maximum !== "number"
		|| !Number.isFinite( minimum ) || !Number.isFinite( maximum )
		|| minimum >= maximum ) {
		throw new TypeError(
			"A slider range must be finite and increasing.",
		);
	}
	return Expose;
}

/** Hints that a nonstandard object should use a vector Inspector layout. */
export function InspectorDisplay( hint: string ): typeof Expose {
	if ( hint !== "Vector2" && hint !== "Vector3" ) {
		throw new TypeError( "A display hint must name Vector2 or Vector3." );
	}
	return Expose;
}

/** Overrides the name used for editor display and map authoring. */
export function ShowAs( name: string ) {
	const displayName = name.trim();

	if ( !displayName ) {
		throw new TypeError( "A component display name must be nonempty." );
	}
	return ( component: TComponentClass ): void => {
		DisplayNames.set( component, displayName );
	};
}

/** Keeps initialisms together and removes the engine component prefix. */
export function DefaultComponentDisplayName( name: string ): string {
	return name.replace( /^C(?=\p{Lu})/u, "" )
		.replace( /(\p{Ll})(\p{Lu})/gu, "$1 $2" );
}

export function GetComponentDisplayName(
	key: string, constructor: TComponentConstructor,
): string {
	return DisplayNames.get( constructor ) ?? DefaultComponentDisplayName( key );
}
