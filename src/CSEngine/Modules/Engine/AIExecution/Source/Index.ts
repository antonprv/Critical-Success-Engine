import type { FactSnapshot } from "../../AIFacts/Source/Index.ts";

export interface FActionContext {
	readonly ActorId: string;
	readonly GoalRevision: number;
	readonly Facts: FactSnapshot;
	readonly Signal: AbortSignal;
}

/** Providers observe cancellation at safe points and own their cleanup. */
export type ActionProvider = ( context: FActionContext ) => void | Promise<void>;

/** Resolves project actions by stable ID for scripts and planners. */
export class CSActionRegistry {
	private readonly providers = new Map<string, ActionProvider>();

	public Register( id: string, provider: ActionProvider ): void {
		if ( id.trim().length === 0 || this.providers.has( id ) ) {
			throw new Error( `Invalid or duplicate action ID "${ id }"` );
		}
		this.providers.set( id, provider );
	}

	public async Execute( id: string, context: FActionContext ): Promise<void> {
		context.Signal.throwIfAborted();
		const provider = this.providers.get( id );

		if ( provider === undefined ) {
			throw new Error( `Unknown action "${ id }"` );
		}
		await provider( context );
	}
}

/** Legacy constructor name. Same function as {@link CSActionRegistry}. */
export { CSActionRegistry as ActionRegistry };

/** @deprecated Use FActionContext. */
export type { FActionContext as ActionContext };
