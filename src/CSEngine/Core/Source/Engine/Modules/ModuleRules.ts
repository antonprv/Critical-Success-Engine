// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * A module's build rules, in the manner of Unreal's <Module>.Build.cs: a file
 * <Module>.Build.ts next to the module's entry says which modules it depends
 * on, publicly (those that depend on it see them too) or privately (only it
 * does), and may decide by the build: the platform, the configuration, the
 * target. The .cseproject (.cseplugin) only lists the modules, as a .uproject
 * (.uplugin) does.
 *
 *   // Source/Starfall.Build.ts
 *   import type { ModuleRules } from "@cse/core/build";
 *
 *   export default ( ( target ) => ( {
 *       PublicDependencies: [ "Engine" ],
 *       PrivateDependencies: target.Platform === "Desktop" ? [ "Saves" ] : [],
 *   } ) ) satisfies ModuleRules;
 *
 * Only types are imported: the build reads the file as it is, with no engine
 * code. "Engine" stands for every module of the engine.
 */

/** Where the game runs. */
export type RulesPlatform = "Web" | "Desktop";

/**
 * Dev: a development build (__DEV__ on); Test: what players get, with the
 * developer console; Prod: what players get.
 */
export type RulesConfiguration = "Dev" | "Test" | "Prod";

/** What is built: the game, or the editor (which also has editor modules). */
export type RulesTarget = "Game" | "Editor";

/** What a rules file may decide by (ReadOnlyTargetRules). */
export interface ModuleRulesTarget {
	Platform: RulesPlatform;
	Configuration: RulesConfiguration;
	Target: RulesTarget;
}

/** What a rules file says. */
export interface ModuleRulesValues {
	/**
	 * Modules it needs that those depending on it see too
	 * (PublicDependencyModuleNames).
	 */
	PublicDependencies?: readonly string[];
	/** Modules only it needs (PrivateDependencyModuleNames). */
	PrivateDependencies?: readonly string[];
}

/** A rules file's default export: the rules, or a function of the build. */
export type ModuleRules =
	| ModuleRulesValues
	| ( ( target: ModuleRulesTarget ) => ModuleRulesValues );

/** A module's dependencies for one build. */
export interface ResolvedRules {
	Public: string[];
	Private: string[];
}

/** The rules file of a module: next to its entry, named after it. */
export const RulesFileName = ( module: string ): string => (
	`${ module }.Build.ts`
);

/** The engine's core module: every game has it (ECS, time, scenes, DI...). */
export const CoreModuleName = "Engine";

/**
 * The engine's modules: the core, then what a project may leave out. The
 * dependency "Engine" (of a project's or a plugin's module) stands for all of
 * them; an engine module's own rules name them one by one.
 */
export const EngineModuleNames: readonly string[] = [
	CoreModuleName,
	"Physics",
	"Sdf",
	"CSharpScripting",
	"Audio",
	"CSRender",
];

/**
 * The modules a build has: those asked for and what they need, on and on
 * (public and private dependencies alike: both are loaded).
 */
export function EnabledModules(
	roots: readonly string[],
	nodes: readonly RulesNode[],
): string[] {
	const byName = new Map( nodes.map( ( node ) => [ node.Name, node ] ) );
	const out: string[] = [];
	const Add = ( name: string ): void => {
		if ( out.includes( name ) ) {
			return;
		}
		out.push( name );
		const node = byName.get( name );

		for ( const next of [
			...node?.Rules.Public ?? [],
			...node?.Rules.Private ?? [],
		] ) {
			Add( next );
		}
	};

	for ( const name of roots ) {
		Add( name );
	}
	return out;
}

const Names = ( value: unknown, what: string, file: string ): string[] => {
	if ( value === undefined ) {
		return [];
	}
	if ( !Array.isArray( value )
		|| value.some( ( name ) => typeof name !== "string" ) ) {
		throw new Error(
			`${ file }: ${ what } must be a list of module names`,
		);
	}
	return [ ...new Set( value as string[] ) ];
};

/**
 * A rules file's export for one build, checked: the dependencies, public and
 * private (a module named in both is public).
 */
export function ApplyRules(
	rules: unknown,
	target: ModuleRulesTarget,
	file: string,
): ResolvedRules {
	const values: unknown = typeof rules === "function"
		? ( rules as ( target: ModuleRulesTarget ) => unknown )( target )
		: rules;

	if ( typeof values !== "object" || values === null ) {
		throw new Error(
			`${ file }: the default export must be the module's rules `
				+ "(or a function of the build that returns them)",
		);
	}
	const record = values as Record<string, unknown>;
	const unknownKeys = Object.keys( record ).filter(
		( key ) => key !== "PublicDependencies"
			&& key !== "PrivateDependencies",
	);

	if ( unknownKeys.length > 0 ) {
		throw new Error(
			`${ file }: unknown rules ${ unknownKeys.join( ", " ) }`,
		);
	}
	const publicNames = Names(
		record["PublicDependencies"],
		"PublicDependencies",
		file,
	);

	return {
		Public: publicNames,
		Private: Names(
			record["PrivateDependencies"],
			"PrivateDependencies",
			file,
		).filter( ( name ) => !publicNames.includes( name ) ),
	};
}

/** "Engine" in a list of dependencies, put as the engine's modules. */
export function ExpandEngine(
	names: readonly string[],
	engine: readonly string[] = EngineModuleNames,
): string[] {
	const out: string[] = [];

	for ( const name of names ) {
		for ( const expanded of name === "Engine" ? engine : [ name ] ) {
			if ( !out.includes( expanded ) ) {
				out.push( expanded );
			}
		}
	}
	return out;
}

/** A module in the graph: its name and dependencies. */
export interface RulesNode {
	Name: string;
	Rules: ResolvedRules;
}

/**
 * What is wrong with the modules' dependencies, as messages: a dependency on
 * a module that isn't there, a module that depends on itself through others.
 */
export function CheckModuleGraph( nodes: readonly RulesNode[] ): string[] {
	const byName = new Map( nodes.map( ( node ) => [ node.Name, node ] ) );
	const errors: string[] = [];
	const Needs = ( node: RulesNode ): string[] => [
		...node.Rules.Public,
		...node.Rules.Private,
	];

	for ( const node of nodes ) {
		for ( const name of Needs( node ) ) {
			if ( !byName.has( name ) ) {
				errors.push(
					`Module "${ node.Name }" depends on "${ name }", which `
						+ "is not a module of the project, its plugins or "
						+ "the engine",
				);
			}
		}
	}
	// cycles: a depth-first walk, each cycle reported once
	const done = new Set<string>();
	const Walk = ( node: RulesNode, path: string[] ): void => {
		if ( path.includes( node.Name ) ) {
			const cycle = [
				...path.slice( path.indexOf( node.Name ) ),
				node.Name,
			];

			errors.push(
				`Circular module dependency: ${ cycle.join( " -> " ) }`,
			);
			return;
		}
		if ( done.has( node.Name ) ) {
			return;
		}
		for ( const name of Needs( node ) ) {
			const next = byName.get( name );

			if ( next ) {
				Walk( next, [ ...path, node.Name ] );
			}
		}
		done.add( node.Name );
	};

	for ( const node of nodes ) {
		Walk( node, [] );
	}
	return errors;
}

/**
 * The modules a module sees: its own dependencies, public and private, and
 * what each of them depends on publicly, on and on (as in Unreal: a private
 * dependency's own dependencies stay hidden unless it shares them publicly).
 */
export function VisibleModules(
	name: string,
	nodes: readonly RulesNode[],
): string[] {
	const byName = new Map( nodes.map( ( node ) => [ node.Name, node ] ) );
	const node = byName.get( name );
	const seen: string[] = [];
	const Add = ( module: string ): void => {
		if ( seen.includes( module ) || module === name ) {
			return;
		}
		seen.push( module );
		for ( const next of byName.get( module )?.Rules.Public ?? [] ) {
			Add( next );
		}
	};

	for ( const module of [
		...node?.Rules.Public ?? [],
		...node?.Rules.Private ?? [],
	] ) {
		Add( module );
	}
	return seen;
}
