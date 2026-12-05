// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

const MethodIdentifier = /^[A-Za-z_$][\w$]*$/u;

const MaxMethodBodyLength = 16384;

export type FMethodBodyResult = "applied" | "deferred";

interface ILiveEntity {
	IsDestroyed: boolean;
	Components: readonly object[];
}

interface IMethodSite {
	target: object;
	descriptor: PropertyDescriptor;
}

function CompileMethodBody(
	body: string,
): ( ( ...args: unknown[] ) => unknown ) | null {
	if ( body.length === 0 || body.length > MaxMethodBodyLength ) {
		return null;
	}
	try {
		return new Function( body ) as ( ...args: unknown[] ) => unknown;
	} catch {
		return null;
	}
}

function MethodSite(
	component: object, methodName: string,
): IMethodSite | null {
	const own = Object.getOwnPropertyDescriptor( component, methodName );

	if ( own !== undefined ) {
		return AcceptSite( component, own );
	}
	const prototype = Object.getPrototypeOf( component ) as object | null;

	if ( prototype === null ) {
		return null;
	}
	const inherited = Object.getOwnPropertyDescriptor( prototype, methodName );

	if ( inherited === undefined ) {
		return null;
	}
	return AcceptSite( prototype, inherited );
}

function AcceptSite(
	target: object, descriptor: PropertyDescriptor,
): IMethodSite | null {
	if ( typeof descriptor.value !== "function" ) {
		return null;
	}
	if ( descriptor.writable === false && descriptor.configurable === false ) {
		return null;
	}
	return { target, descriptor };
}

function WriteMethod(
	target: object,
	methodName: string,
	compiled: ( ...args: unknown[] ) => unknown,
	descriptor: PropertyDescriptor,
): void {
	if ( descriptor.writable === false ) {
		Object.defineProperty( target, methodName, {
			value: compiled,
			writable: false,
			configurable: true,
			enumerable: false,
		} );
		return;
	}
	( target as Record<string, unknown> )[methodName] = compiled;
}

/**
 * Installs one existing method body on the live components of one type.
 * The scene is not reloaded and no component is constructed.
 */
export function ApplyPlayMethodBody(
	loading: boolean,
	sceneId: string | null,
	entities: readonly ILiveEntity[],
	componentName: string,
	methodName: string,
	body: string,
): FMethodBodyResult {
	if ( loading || sceneId === null ) {
		return "deferred";
	}
	if ( !MethodIdentifier.test( componentName ) ) {
		return "deferred";
	}
	if ( !MethodIdentifier.test( methodName ) ) {
		return "deferred";
	}
	const compiled = CompileMethodBody( body );

	if ( compiled === null ) {
		return "deferred";
	}
	const sites = new Map<object, PropertyDescriptor>();
	let matched = false;

	for ( const entity of entities ) {
		if ( entity.IsDestroyed ) {
			continue;
		}
		for ( const component of entity.Components ) {
			if ( component.constructor.name !== componentName ) {
				continue;
			}
			matched = true;
			const site = MethodSite( component, methodName );

			if ( site === null ) {
				return "deferred";
			}
			sites.set( site.target, site.descriptor );
		}
	}
	if ( !matched ) {
		return "deferred";
	}
	for ( const [target, descriptor] of sites ) {
		WriteMethod( target, methodName, compiled, descriptor );
	}
	return "applied";
}
