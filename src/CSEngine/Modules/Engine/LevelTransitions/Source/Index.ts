export {
	PrepareAnchoredPlayerSceneTransition,
	PreparePlayerSceneTransition,
	type PlayerSceneState,
} from "./SceneTransition.ts";

export interface TransitionEndpoint {
	readonly LocationId: string;
	readonly AnchorId: string;
}

/** One directed link between authored endpoints. */
export interface LevelTransition {
	readonly Id: string;
	readonly From: TransitionEndpoint;
	readonly To: TransitionEndpoint;
}

export interface PreparedTransition {
	/** Transfers ownership. The host owns recovery after this call starts. */
	Commit(): void | Promise<void>;
	/** Releases the preparation when cancelled before commit. */
	Cancel(): void | Promise<void>;
}

export type PrepareTransition = (
	actorId: string, link: LevelTransition, signal: AbortSignal,
) => PreparedTransition | Promise<PreparedTransition>;

export class CSLevelTransitions {
	private readonly links = new Map<string, LevelTransition>();
	private readonly active = new Set<string>();

	public constructor( links: readonly LevelTransition[] ) {
		for ( const { Id, From, To } of links ) {
			if ( !Id.trim() || this.links.has( Id )
				|| !From.LocationId.trim() || !From.AnchorId.trim()
				|| !To.LocationId.trim() || !To.AnchorId.trim() ) {
				throw new Error( `Invalid or duplicate transition "${ Id }"` );
			}
			this.links.set( Id, Object.freeze( {
				Id, From: Object.freeze( { ...From } ), To: Object.freeze( { ...To } ),
			} ) );
		}
	}

	/** The host validates actor position and reserves the arrival during preparation. */
	public async Traverse(
		actorId: string, id: string, prepare: PrepareTransition,
		signal: AbortSignal,
	): Promise<void> {
		signal.throwIfAborted();
		const link = this.links.get( id );
		if ( !link ) {
			throw new Error( `Unknown transition "${ id }"` );
		}
		if ( this.active.has( actorId ) ) {
			throw new Error( `Actor "${ actorId }" already has a pending transition` );
		}
		this.active.add( actorId );
		try {
			const prepared = await prepare( actorId, link, signal );
			if ( signal.aborted ) {
				await prepared.Cancel();
				signal.throwIfAborted();
			}
			await prepared.Commit();
		} finally {
			this.active.delete( actorId );
		}
	}
}

/** Legacy constructor name. Same function as {@link CSLevelTransitions}. */
export { CSLevelTransitions as LevelTransitions };
