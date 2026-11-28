export type FFactValue = boolean | number | string;

/** A detached view of one actor's facts for reasoning or validation. */
export interface IFactSnapshot {
	Get( key: string ): FFactValue | undefined;
}

/** Mutable facts owned by one actor. A missing fact reads as undefined. */
export class CSAgentFacts {
	private readonly values = new Map<string, FFactValue>();

	public Set( key: string, value: FFactValue ): void {
		this.values.set( key, value );
	}

	public Delete( key: string ): boolean {
		return this.values.delete( key );
	}

	public Snapshot(): IFactSnapshot {
		const values = new Map( this.values );

		return Object.freeze( {
			Get: ( key: string ) => values.get( key ),
		} );
	}
}

/** Legacy constructor name. Same function as {@link CSAgentFacts}. */
export { CSAgentFacts as AgentFacts };

/** @deprecated Use FFactValue. */
export type { FFactValue as FactValue };
/** @deprecated Use IFactSnapshot. */
export type { IFactSnapshot as FactSnapshot };
