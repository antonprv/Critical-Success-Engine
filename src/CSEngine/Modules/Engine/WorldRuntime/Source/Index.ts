import type { FScenePlacement, IWorldCatalog, FWorldEntityAddress } from "../../WorldData/Source/Index.ts";

export interface FWorldInstanceAddress {
	readonly locationId: string;
	readonly instanceId: string;
}

export interface FWorldInstanceContext extends FWorldInstanceAddress {
	/** Basis of placement.position and placement.rotation. */
	readonly coordinateVersion?: 1 | 2;
	readonly placement: Readonly<FScenePlacement>;
	readonly generation: number;
	readonly signal: AbortSignal;
}

export interface IActiveWorldInstance<T> {
	readonly value: T;
	/** Release only this generation's resources. Must support retry on failure. */
	release(): void | Promise<void>;
}

/** Activation owns cleanup of partial allocations if it rejects. */
export type TWorldInstanceActivator<T> =
	(context: FWorldInstanceContext) => IActiveWorldInstance<T> | Promise<IActiveWorldInstance<T>>;

export interface IPreparedWorldResources {
	/** Release only this generation's resources. Failed releases may be retried. */
	release(): void | Promise<void>;
}

/** On rejection, the preparer owns cleanup of any partial allocations. */
export type IWorldInstancePreparer =
	(context: FWorldInstanceContext) => IPreparedWorldResources | Promise<IPreparedWorldResources>;

interface FWorldInstanceState<TValue> {
	readonly controller: AbortController;
	readonly activation: Promise<IActiveWorldInstance<TValue>>;
	active?: IActiveWorldInstance<TValue>;
	readonly resources: IPreparedWorldResources[];
	retiring: boolean;
	retirement?: Promise<void>;
}

/** Owns live instances; authored addresses stay available in the catalog. */
export class CSWorldRuntime<T> {
	public readonly catalog: IWorldCatalog;
	private readonly _activate: TWorldInstanceActivator<T>;
	private readonly _preparers: readonly IWorldInstancePreparer[];
	private readonly _instances = new Map<string, FWorldInstanceState<T>>();
	private _generation = 0;

	public constructor(
		catalog: IWorldCatalog,
		activate: TWorldInstanceActivator<T>,
		prepare?: IWorldInstancePreparer | readonly IWorldInstancePreparer[],
	) {
		this.catalog = catalog;
		this._activate = activate;
		this._preparers = typeof prepare === "function" ? [prepare] : [...(prepare ?? [])];
	}

	public FindEntity( address: FWorldEntityAddress ): Readonly<FScenePlacement> | undefined {
		return this.findEntity(address);
	}

	public GetActive( address: FWorldInstanceAddress ): T | undefined {
		return this.getActive(address);
	}

	public Load( address: FWorldInstanceAddress ): Promise<T> {
		return this.load(address);
	}

	public Unload( address: FWorldInstanceAddress ): Promise<void> {
		return this.unload(address);
	}

	/** @deprecated Use FindEntity. */
	public findEntity( address: FWorldEntityAddress ): Readonly<FScenePlacement> | undefined {
		return this.catalog.findEntity(address);
	}

	/** @deprecated Use GetActive. */
	public getActive( address: FWorldInstanceAddress ): T | undefined {
		const state = this._instances.get(this.KeyInternal(address));
		return state?.retiring ? undefined : state?.active?.value;
	}

	/** @deprecated Use Load. */
	public async load( address: FWorldInstanceAddress ): Promise<T> {
		const { locationId, instanceId } = address;
		const key = this.KeyInternal(address);
		const existing = this._instances.get(key);
		if (existing?.retiring) {
			await this.unload({ locationId, instanceId });
			return this.load({ locationId, instanceId });
		}

		const state = existing ?? this.StartInternal(key, locationId, instanceId);
		const active = await state.activation;
		state.controller.signal.throwIfAborted();
		return active.value;
	}

	/** @deprecated Use Unload. */
	public unload( address: FWorldInstanceAddress ): Promise<void> {
		const key = this.KeyInternal(address);
		const state = this._instances.get(key);
		if (!state) {
			return Promise.resolve();
		}
		state.retiring = true;
		// Install the shared retirement before notifying synchronous abort listeners.
		state.retirement ??= state.activation
			.then(() => this.ReleaseInternal(state), () => this.ReleaseInternal(state))
			.then(() => { this._instances.delete(key); })
			.finally(() => { delete state.retirement; });
		const retirement = state.retirement;
		state.controller.abort();
		return retirement;
	}

	private async ReleaseInternal( state: FWorldInstanceState<T> ): Promise<void> {
		await state.active?.release();
		delete state.active;
		while (state.resources.length > 0) {
			await state.resources.at(-1)!.release();
			state.resources.pop();
		}
	}

	private StartInternal( key: string, locationId: string, instanceId: string ): FWorldInstanceState<T> {
		const placement = this.catalog.findPlacement(locationId, instanceId);
		if (!placement) {
			throw new Error(`Unknown world instance "${locationId}/${instanceId}"`);
		}
		const controller = new AbortController();
		const context: FWorldInstanceContext = Object.freeze({
			locationId, instanceId, placement, coordinateVersion: this.catalog.coordinateVersion ?? 1,
			generation: ++this._generation,
			signal: controller.signal,
		});
		const state: FWorldInstanceState<T> = {
			controller,
			resources: [],
			retiring: false,
			activation: Promise.resolve().then(async () => {
				for (const prepare of this._preparers) {
					controller.signal.throwIfAborted();
					state.resources.push(await prepare(context));
				}
				controller.signal.throwIfAborted();
				return this._activate(context);
			}).then((active) => {
				state.active = active;
				return active;
			}, async (error: unknown) => {
				if (!state.retiring) {
					state.retiring = true;
					try {
						await this.ReleaseInternal(state);
					} catch (releaseError) {
						throw new AggregateError([error, releaseError], "World instance preparation or activation cleanup failed");
					}
				}
				if (!state.retirement && state.resources.length === 0) {
					this._instances.delete(key);
				}
				throw error;
			}),
		};
		this._instances.set(key, state);
		return state;
	}

	private KeyInternal( { locationId, instanceId }: FWorldInstanceAddress ): string {
		return JSON.stringify([locationId, instanceId]);
	}
}

/** Legacy constructor name. Same function as {@link CSWorldRuntime}. */
export { CSWorldRuntime as WorldRuntime };

/** @deprecated Use FWorldInstanceAddress. */
export type { FWorldInstanceAddress as WorldInstanceAddress };

/** @deprecated Use FWorldInstanceContext. */
export type { FWorldInstanceContext as WorldInstanceContext };

/** @deprecated Use IActiveWorldInstance. */
export type { IActiveWorldInstance as ActiveWorldInstance };

/** @deprecated Use TWorldInstanceActivator. */
export type { TWorldInstanceActivator as WorldInstanceActivator };

/** @deprecated Use IPreparedWorldResources. */
export type { IPreparedWorldResources as PreparedWorldResources };

/** @deprecated Use IWorldInstancePreparer. */
export type { IWorldInstancePreparer as WorldInstancePreparer };
