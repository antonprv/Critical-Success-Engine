import type { ScenePlacement, WorldCatalog, WorldEntityAddress } from "../../WorldData/Source/Index.ts";

export interface WorldInstanceAddress {
	readonly locationId: string;
	readonly instanceId: string;
}

export interface WorldInstanceContext extends WorldInstanceAddress {
	/** Basis of placement.position and placement.rotation. */
	readonly coordinateVersion?: 1 | 2;
	readonly placement: Readonly<ScenePlacement>;
	readonly generation: number;
	readonly signal: AbortSignal;
}

export interface ActiveWorldInstance<T> {
	readonly value: T;
	/** Release only this generation's resources. Must support retry on failure. */
	release(): void | Promise<void>;
}

/** Activation owns cleanup of partial allocations if it rejects. */
export type WorldInstanceActivator<T> =
	(context: WorldInstanceContext) => ActiveWorldInstance<T> | Promise<ActiveWorldInstance<T>>;

export interface PreparedWorldResources {
	/** Release only this generation's resources. Failed releases may be retried. */
	release(): void | Promise<void>;
}

/** On rejection, the preparer owns cleanup of any partial allocations. */
export type WorldInstancePreparer =
	(context: WorldInstanceContext) => PreparedWorldResources | Promise<PreparedWorldResources>;

interface InstanceState<T> {
	readonly controller: AbortController;
	readonly activation: Promise<ActiveWorldInstance<T>>;
	active?: ActiveWorldInstance<T>;
	readonly resources: PreparedWorldResources[];
	retiring: boolean;
	retirement?: Promise<void>;
}

/** Owns live instances; authored addresses stay available in the catalog. */
export class WorldRuntime<T> {
	public readonly catalog: WorldCatalog;
	private readonly _activate: WorldInstanceActivator<T>;
	private readonly _preparers: readonly WorldInstancePreparer[];
	private readonly _instances = new Map<string, InstanceState<T>>();
	private _generation = 0;

	public constructor(
		catalog: WorldCatalog,
		activate: WorldInstanceActivator<T>,
		prepare?: WorldInstancePreparer | readonly WorldInstancePreparer[],
	) {
		this.catalog = catalog;
		this._activate = activate;
		this._preparers = typeof prepare === "function" ? [prepare] : [...(prepare ?? [])];
	}

	public FindEntity( address: WorldEntityAddress ): Readonly<ScenePlacement> | undefined {
		return this.findEntity(address);
	}

	public GetActive( address: WorldInstanceAddress ): T | undefined {
		return this.getActive(address);
	}

	public Load( address: WorldInstanceAddress ): Promise<T> {
		return this.load(address);
	}

	public Unload( address: WorldInstanceAddress ): Promise<void> {
		return this.unload(address);
	}

	/** @deprecated Use FindEntity. */
	public findEntity( address: WorldEntityAddress ): Readonly<ScenePlacement> | undefined {
		return this.catalog.findEntity(address);
	}

	/** @deprecated Use GetActive. */
	public getActive( address: WorldInstanceAddress ): T | undefined {
		const state = this._instances.get(this.KeyInternal(address));
		return state?.retiring ? undefined : state?.active?.value;
	}

	/** @deprecated Use Load. */
	public async load( address: WorldInstanceAddress ): Promise<T> {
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
	public unload( address: WorldInstanceAddress ): Promise<void> {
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

	private async ReleaseInternal( state: InstanceState<T> ): Promise<void> {
		await state.active?.release();
		delete state.active;
		while (state.resources.length > 0) {
			await state.resources.at(-1)!.release();
			state.resources.pop();
		}
	}

	private StartInternal( key: string, locationId: string, instanceId: string ): InstanceState<T> {
		const placement = this.catalog.findPlacement(locationId, instanceId);
		if (!placement) {
			throw new Error(`Unknown world instance "${locationId}/${instanceId}"`);
		}
		const controller = new AbortController();
		const context: WorldInstanceContext = Object.freeze({
			locationId, instanceId, placement, coordinateVersion: this.catalog.coordinateVersion ?? 1,
			generation: ++this._generation,
			signal: controller.signal,
		});
		const state: InstanceState<T> = {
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

	private KeyInternal( { locationId, instanceId }: WorldInstanceAddress ): string {
		return JSON.stringify([locationId, instanceId]);
	}
}

export { WorldRuntime as CSWorldRuntime };
