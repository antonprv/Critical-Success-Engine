// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CComponent, TComponentConstructor } from "./Component.ts";

type TComponentClass = abstract new ( ...args: never[] ) => CComponent;

const DisplayNames = new WeakMap<TComponentClass, string>();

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
