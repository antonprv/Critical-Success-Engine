export type NavigationPoint = readonly [number, number, number];

export interface NavigationProfile {
	readonly Id: string;
	readonly Clearance: number;
}

/** Positions are expressed in the named world space. */
export interface NavigationRequest {
	readonly ActorId: string;
	readonly RequestId: number;
	readonly GoalRevision: number;
	readonly WorldSpace: string;
	readonly RegionRevision: number;
	readonly Start: NavigationPoint;
	readonly Goal: NavigationPoint;
	readonly AcceptanceRadius: number;
	readonly Profile: NavigationProfile;
}

export type NavigationResult =
	| { readonly State: "Ready" | "Partial"; readonly Points: readonly NavigationPoint[]; }
	| { readonly State: "WaitingForData" | "Unreachable"; };

export type NavigationProvider = (
	request: NavigationRequest,
	signal: AbortSignal,
) => NavigationResult | Promise<NavigationResult>;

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
		request: NavigationRequest,
	): Promise<NavigationResult | { readonly State: "Cancelled"; }> {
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
