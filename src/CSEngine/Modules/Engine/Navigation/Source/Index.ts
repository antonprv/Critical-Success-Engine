export type FNavigationPoint = readonly [number, number, number];

export interface FNavigationProfile {
	readonly Id: string;
	readonly Clearance: number;
}

/** Positions are expressed in the named world space. */
export interface FNavigationRequest {
	readonly ActorId: string;
	readonly RequestId: number;
	readonly GoalRevision: number;
	readonly WorldSpace: string;
	readonly RegionRevision: number;
	readonly Start: FNavigationPoint;
	readonly Goal: FNavigationPoint;
	readonly AcceptanceRadius: number;
	readonly Profile: FNavigationProfile;
}

export type FNavigationResult =
	| { readonly State: "Ready" | "Partial"; readonly Points: readonly FNavigationPoint[]; }
	| { readonly State: "WaitingForData" | "Unreachable"; };

export type NavigationProvider = (
	request: FNavigationRequest,
	signal: AbortSignal,
) => FNavigationResult | Promise<FNavigationResult>;

/** Owns one actor's current query. Cancel it when the actor or region retires. */
export class CSNavigationQuery {
	private active: AbortController | undefined;

	public Cancel(): void {
		const previous = this.active;
		this.active = undefined;
		previous?.abort();
	}

	public async Search(
		provider: NavigationProvider,
		request: FNavigationRequest,
	): Promise<FNavigationResult | { readonly State: "Cancelled"; }> {
		const previous = this.active;
		const current = new AbortController();
		this.active = current;
		previous?.abort();
		try {
			if (!current.signal.aborted) {
				const result = await provider( request, current.signal );

				if (!current.signal.aborted) {
					return result;
				}
			}
			return { State: "Cancelled" };
		} catch ( error ) {
			if (current.signal.aborted) {
				return { State: "Cancelled" };
			}
			throw error;
		} finally {
			if (this.active === current) {
				this.active = undefined;
			}
		}
	}
}

/** Legacy constructor name. Same function as {@link CSNavigationQuery}. */
export { CSNavigationQuery as NavigationQuery };

/** @deprecated Use FNavigationPoint. */
export type { FNavigationPoint as NavigationPoint };
/** @deprecated Use FNavigationProfile. */
export type { FNavigationProfile as NavigationProfile };
/** @deprecated Use FNavigationRequest. */
export type { FNavigationRequest as NavigationRequest };
/** @deprecated Use FNavigationResult. */
export type { FNavigationResult as NavigationResult };
