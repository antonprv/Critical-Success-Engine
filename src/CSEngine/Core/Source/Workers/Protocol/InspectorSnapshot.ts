// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FVec2 } from "../../Engine/Math/Vec2";
import { FVec3 } from "../../Engine/Math/Vec3";

export type FInspectorSnapshotValue = string | number | boolean | null
	| FInspectorSnapshotValue[] | { [key: string]: FInspectorSnapshotValue; };

/** Copies bounded JSON-shaped data without reading accessor properties. */
export function CopyInspectorSnapshot( input: unknown ): { value: FInspectorSnapshotValue; } | null {
	let remainingNodes = 256;
	let remainingText = 16384;
	const ancestors = new Set<object>();
	const readText = ( value: string ): boolean => {
		remainingText -= value.length;
		return value.length <= 4096 && remainingText >= 0;
	};
	const readOwnValue = ( object: object, key: string, depth: number ): FInspectorSnapshotValue | undefined => {
		const descriptor = Object.getOwnPropertyDescriptor( object, key );
		return descriptor && Object.hasOwn( descriptor, "value" ) ? copy( descriptor.value, depth ) : undefined;
	};
	const copy = ( value: unknown, depth: number ): FInspectorSnapshotValue | undefined => {
		if ( --remainingNodes < 0 || depth > 8 ) return undefined;
		if ( value === null || typeof value === "boolean" ) return value;
		if ( typeof value === "number" ) return Number.isFinite( value ) ? value : undefined;
		if ( typeof value === "string" ) return readText( value ) ? value : undefined;
		if ( typeof value !== "object" || ancestors.has( value ) ) return undefined;
		ancestors.add( value );
		try {
			if ( Array.isArray( value ) ) {
				const length = Object.getOwnPropertyDescriptor( value, "length" )?.value;
				if ( !Number.isSafeInteger( length ) || length < 0 || length > remainingNodes ) return undefined;
				if ( Object.keys( value ).length !== length ) return undefined;
				const array: FInspectorSnapshotValue[] = [];
				for ( let index = 0; index < length; index++ ) {
					const item = readOwnValue( value, String( index ), depth + 1 );
					if ( item === undefined ) return undefined;
					array.push( item );
				}
				return array;
			}
			const prototype = Object.getPrototypeOf( value );
			const axes = prototype === FVec3.prototype ? ["X", "Y", "Z"]
				: prototype === FVec2.prototype ? ["X", "Y"] : undefined;
			if ( !axes && prototype !== null && prototype !== Object.prototype ) return undefined;
			const entries: [string, FInspectorSnapshotValue][] = [];
			for ( const key of axes ?? Object.keys( value ) ) {
				if ( !readText( key ) ) return undefined;
				const item = readOwnValue( value, key, depth + 1 );
				if ( item === undefined || ( axes && typeof item !== "number" ) ) return undefined;
				entries.push( [key, item] );
			}
			return Object.fromEntries( entries );
		} finally {
			ancestors.delete( value );
		}
	};
	try {
		const value = copy( input, 0 );
		return value === undefined ? null : { value };
	} catch {
		return null;
	}
}
