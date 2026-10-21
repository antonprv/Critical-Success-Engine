// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * What stands in for an engine module's service when the build hasn't the
 * module (ModuleRules.ts): the engine's own calls (`known`: a frame's tick, a
 * scene without that part) work and do nothing, and anything else - a
 * script's call - says which module is missing and how to add it.
 */
export function MissingModule<T extends object>(
	module: string,
	known: Partial<T>,
): T {
	return new Proxy( known, {
		get: ( target, key ) => {
			if ( key in target ) {
				return ( target as Record<PropertyKey, unknown> )[key];
			}
			// not a promise, not inspected: nothing to say
			if ( typeof key === "symbol" || key === "then" ) {
				return undefined;
			}
			throw new Error( MissingModuleMessage( module, key ) );
		},
	} ) as T;
}

/** Why `what` is not there: the module isn't in the project's build. */
export function MissingModuleMessage( module: string, what: string ): string {
	return `${ what } is part of the engine's ${ module } module, which this `
		+ "project's build has not: add it to a module's rules file "
		+ `(<Module>.Build.ts: PrivateDependencies: [ "${ module }" ], or `
		+ "\"Engine\" for every module)";
}
