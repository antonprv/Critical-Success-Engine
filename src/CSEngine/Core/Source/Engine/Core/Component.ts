// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IEngineContext } from "./EngineContext";
import type { CSEntity } from "./Entity";
import type { CSTransform } from "./Transform";
import type { CSInputService } from "../Services/InputService";
import type { CSUiService } from "../Services/UiService";

/**
 * Base class of everything attached to an {@link CSEntity}: subclass it,
 * override the hooks you need, list it in a scene manifest
 * (`Comp(Spinner, { Speed: 3 })` sets public fields after the
 * parameterless constructor).
 *
 * Components run top to bottom in manifest order:
 *   Awake once, after the whole batch exists; Start once, before the first
 *   update; OnInputUpdate, Update, OnUIUpdate every rendered frame;
 *   OnPhysicsUpdate every physics step; OnCollision* / OnTrigger* when an
 *   overlap starts or ends; OnDestroy once. `OnPhysicsSync` is for physics body
 *   components (copy the snapshot into Transform); scripts don't override it.
 */
export abstract class CComponent {
	/** Set by the engine before Awake. */
	public Entity!: CSEntity;

	/**
	 * Disabled components are skipped by every per-frame/per-step hook
	 * (Awake/Start/OnDestroy still run).
	 */
	public Enabled = true;

	public get Engine(): IEngineContext {
		return this.Entity.Engine;
	}

	public get Transform(): CSTransform {
		return this.Entity.Transform;
	}

	/**
	 * Temporary version-1 coordinate view; new component code uses Transform.
	 */
	public get LegacyTransform(): CSTransform {
		return this.Entity.LegacyTransform;
	}

	public Awake(): void {
		/* hook */
	}

	public Start(): void {
		/* hook */
	}

	public Update( _dt: number ): void {
		/* hook */
	}

	public OnPhysicsUpdate( _dt: number ): void {
		/* hook */
	}

	public OnInputUpdate(
		_input: CSInputService,
		_dt: number,
	): void {
		/* hook */
	}

	public OnUIUpdate( _ui: CSUiService, _dt: number ): void {
		/* hook */
	}

	public OnCollisionEnter( _other: CSEntity ): void {
		/* hook */
	}

	public OnCollisionExit( _other: CSEntity ): void {
		/* hook */
	}

	public OnTriggerEnter( _other: CSEntity ): void {
		/* hook */
	}

	public OnTriggerExit( _other: CSEntity ): void {
		/* hook */
	}

	public OnDestroy(): void {
		/* hook */
	}

	/**
	 * The entity was switched back on (`Entity.Active = true`), e.g. taken out
	 * of an EntityPool.
	 */
	public OnEnable(): void {
		/* hook */
	}

	/**
	 * The entity was switched off (`Entity.Active = false`), e.g. returned to
	 * an EntityPool.
	 */
	public OnDisable(): void {
		/* hook */
	}

	public OnPhysicsSync(): void {
		/* engine hook */
	}

	/**
	 * Set by the engine once Awake / Start ran; used for lifecycle bookkeeping.
	 */
	public _awoken = false;

	public _started = false;
}

/** Legacy constructor name. Same function as {@link CComponent}. */
export { CComponent as Component };

export type TComponentConstructor<
	T extends CComponent = CComponent,
> = ( new () => T ) & {
	/** Legacy components require a pose unless declared non-spatial. */
	readonly bRequiresTransform?: boolean;
	PrepareMapProps?(
		props: Readonly<Record<string, unknown>>,
		components: readonly import( "./EntityManifest" ).FComponentManifest[],
		render: IEngineContext["Render"],
	): Promise<Record<string, unknown>> | undefined;
	/** Convert version-1 authored properties to this component's native API. */
	ToNativeSceneProps?( props: Readonly<Record<string, unknown>> ): Record<
		string,
		unknown
	>;
	/** Convert authoring-space values supplied in a Blender-basis scene. */
	ToLegacySceneProps?( props: Readonly<Record<string, unknown>> ): Record<
		string,
		unknown
	>;
};

/** @deprecated Use TComponentConstructor. */
export type { TComponentConstructor as ComponentConstructor };

export {
	Expose, ExposeAs, InspectorDisplay, InspectorSlider, ShowAs,
} from "./ComponentNames";
