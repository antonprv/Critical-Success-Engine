// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** What REA's JavaScript application analysis recovered from a build (analyze-javascript-application's Evidence). */
export interface FJsRecovery {
	/** The scripts it read. */
	Files: string[];
	/** Scripts it found a source map for (a sourceMappingURL, a map beside them). */
	SourceMaps: string[];
	/** Names it read off declarations: functions, classes, variables, parameters. */
	Declared: Set<string>;
	/** Names of properties and methods (left as they are by design: the workers' messages read them). */
	Properties: Set<string>;
	/** Names modules import and export by. */
	Exports: Set<string>;
}

type FReaEvidenceNode = Record<string, unknown>;

const Text = ( value: unknown ): string | null => ( typeof value === "string" && value !== "" ? value : null );

/** Walks REA's Evidence for what it says it recovered (it is large: an iterative walk, no recursion). */
export function ReadJsEvidence( evidence: unknown ): FJsRecovery {
	const recovery: FJsRecovery = { Files: [], SourceMaps: [], Declared: new Set(), Properties: new Set(), Exports: new Set() };
	const stack: unknown[] = [evidence];

	while ( stack.length > 0 ) {
		const value = stack.pop();

		if ( Array.isArray( value ) ) {
			stack.push( ...value );
			continue;
		}
		if ( value === null || typeof value !== "object" ) {
			continue;
		}
		const node = value as FReaEvidenceNode;
		const properties = ( node["properties"] ?? {} ) as FReaEvidenceNode;

		switch ( node["kind"] ) {
			case "javascript-asset":
				for ( const observation of ( node["observations"] ?? [] ) as FReaEvidenceNode[] ) {
					const path = Text( observation["label"] )!;

					recovery.Files.push( path );
					if ( observation["source_map_reference"] !== null && observation["source_map_reference"] !== undefined ) {
						recovery.SourceMaps.push( path );
					}
				}
				break;
			case "function":
			case "binding":
			case "parameter": {
				const name = Text( properties["name"] ) ?? Text( node["label"] );
				// a class's method is a property: its name stays, by design
				const method = String( ( node["identity"] as FReaEvidenceNode | undefined )?.["role_key"] ?? "" ).includes( ":method:" );

				if ( name ) {
					( method ? recovery.Properties : recovery.Declared ).add( name );
				}
				break;
			}
			case "property-slot": {
				const name = Text( node["label"] ) ?? Text( properties["name"] );

				if ( name ) {
					recovery.Properties.add( name );
				}
				break;
			}
		}
		for ( const key of ["imported_name", "exported_name"] ) {
			const name = Text( node[key] );

			if ( name ) {
				recovery.Exports.add( name );
			}
		}
		for ( const child of Object.values( node ) ) {
			if ( child !== null && typeof child === "object" ) {
				stack.push( child );
			}
		}
	}
	return recovery;
}

/** One method of REA's managed member inspection, as far as the check needs it. */
export interface FManagedMethod { Type: string; Name: string; IlBytes: number; }

/** The methods of an assembly (inspect-managed-members' Evidence) with how much IL each still has. */
export function ReadManagedEvidence( evidence: unknown ): FManagedMethod[] {
	const result = ( evidence as { normalized_result: { methods: FReaEvidenceNode[]; }; } ).normalized_result;

	return result.methods.map( ( method ) => ( {
		Type: Text( method["declaring_type"] ) ?? "",
		Name: Text( method["name"] ) ?? "",
		IlBytes: Number( ( method["body"] as FReaEvidenceNode | null )?.["il_size"] ?? 0 ),
	} ) );
}

/** @deprecated Use FJsRecovery. */
export type { FJsRecovery as JsRecovery };

/** @deprecated Use FManagedMethod. */
export type { FManagedMethod as ManagedMethod };
