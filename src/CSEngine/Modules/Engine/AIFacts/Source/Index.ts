export type FactValue = boolean | number | string;

/** A detached view of one actor's facts for reasoning or validation. */
export interface FactSnapshot {
	Get( key: string ): FactValue | undefined;
}

/** Mutable facts owned by one actor. A missing fact reads as undefined. */
export class CSAgentFacts {
	private readonly values = new Map<string, FactValue>();

	public Set( key: string, value: FactValue ): void {
		this.values.set( key, value );
	}

	public Delete( key: string ): boolean {
		return this.values.delete( key );
	}

	public Snapshot(): FactSnapshot {
		const values = new Map( this.values );

		return Object.freeze( {
			Get: ( key: string ) => values.get( key ),
		} );
	}
}

/** Legacy constructor name. Same function as {@link CSAgentFacts}. */
export { CSAgentFacts as AgentFacts };
