// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysBodyType } from "../../Workers/Common/CommonEnums";

/** Changes on spawn and teleport, even when an entity or slot is reused. */
export interface FPhysicsRenderBinding {
	readonly Slot: number;
	Version: number;
	/** Zero until a matching pose is consumed by an accepted logic step. */
	Epoch: number;
	/** -1 until confirmed; loading steps do not establish this boundary. */
	FirstRawStep: number;
	FirstLogicalStep: number;
}

/** Ledger row. Pose fields record the newest snapshot that can confirm it. */
export interface FRenderBindingRecord extends FPhysicsRenderBinding {
	EntityId: number;
	PoseEpoch: number;
	PoseVersion: number;
}

/**
 * Slot and version ledger for dynamic bodies the renderer may sample.
 * PhysicsService still owns body commands and notifies after a pose enqueue.
 */
export class CSPhysicsRenderBindings {
	private readonly _byEntity = new Map<number, FRenderBindingRecord>();

	private readonly _bySlot: ( FRenderBindingRecord | undefined )[] = [];

	private readonly _pending = new Set<FRenderBindingRecord>();

	// Survives Clear so a respawn cannot reuse a version.
	private _nextVersion = 1;

	private _epoch = 0;

	private _step = -1;

	private _renderVersion = 0;

	private readonly _onChange: (
		entityId: number,
		binding: Readonly<FPhysicsRenderBinding>,
		active: boolean,
	) => void;

	public constructor(
		onChange: (
			entityId: number,
			binding: Readonly<FPhysicsRenderBinding>,
			active: boolean,
		) => void,
	) {
		this._onChange = onChange;
	}

	/**
	 * Drops any previous row, then records a dynamic body with a real slot.
	 * Static, kinematic and negative slots stay unbound.
	 */
	public Assign(
		entityId: number,
		bodyType: EPhysBodyType,
		renderSlot: number | undefined,
	): FRenderBindingRecord | undefined {
		this.Remove( entityId );
		if ( bodyType !== EPhysBodyType.Dynamic
			|| renderSlot === undefined || renderSlot < 0 ) {
			return undefined;
		}
		const binding: FRenderBindingRecord = {
			EntityId: entityId,
			Slot: renderSlot,
			Version: this._nextVersion++,
			Epoch: 0,
			FirstRawStep: -1,
			FirstLogicalStep: -1,
			PoseEpoch: 0,
			PoseVersion: 0,
		};

		this._byEntity.set( entityId, binding );
		this._pending.add( binding );
		this._bySlot[binding.Slot] = binding;
		this._onChange( entityId, binding, true );
		return binding;
	}

	/**
	 * Invalidates confirmation on the same object after a teleport.
	 * The caller notifies after the pose command is queued.
	 */
	public Rebind( entityId: number ): FRenderBindingRecord | undefined {
		const binding = this._byEntity.get( entityId );

		if ( !binding ) {
			return undefined;
		}
		binding.Version = this._nextVersion++;
		binding.Epoch = 0;
		binding.FirstRawStep = -1;
		binding.FirstLogicalStep = -1;
		binding.PoseEpoch = 0;
		binding.PoseVersion = 0;
		this._pending.add( binding );
		return binding;
	}

	public Get(
		entityId: number,
	): FRenderBindingRecord | undefined {
		return this._byEntity.get( entityId );
	}

	public Remove( entityId: number ): void {
		const binding = this._byEntity.get( entityId );

		if ( !binding ) {
			return;
		}
		this._onChange( entityId, binding, false );
		// A reused slot belongs to the newer body and must stay addressable.
		if ( this._bySlot[binding.Slot] === binding ) {
			this._bySlot[binding.Slot] = undefined;
		}
		this._pending.delete( binding );
		this._byEntity.delete( entityId );
	}

	public NotifySlot( slot: number ): void {
		const binding = this._bySlot[slot];

		if ( binding ) {
			this._onChange( binding.EntityId, binding, true );
		}
	}

	/**
	 * Accepts pending rows only when the cached pose and the snapshot
	 * watermark are both at least the row's version, in the same world.
	 */
	public Confirm( logicalStep: number, failed: boolean ): void {
		if ( this._pending.size === 0 || failed || this._epoch <= 0 ) {
			return;
		}
		for ( const binding of this._pending ) {
			if ( binding.PoseEpoch === this._epoch
				&& binding.PoseVersion >= binding.Version
				&& this._renderVersion >= binding.Version ) {
				binding.Epoch = this._epoch;
				binding.FirstRawStep = this._step;
				binding.FirstLogicalStep = logicalStep;
				this._pending.delete( binding );
				this._onChange( binding.EntityId, binding, true );
			}
		}
	}

	public ObserveSnapshot(
		epoch: number, step: number, renderVersion: number,
	): void {
		this._epoch = epoch;
		this._step = step;
		this._renderVersion = renderVersion;
	}

	/** A confirmed row keeps the first pose that established it. */
	public NotePose( binding: FRenderBindingRecord ): void {
		if ( binding.FirstRawStep < 0 ) {
			binding.PoseEpoch = this._epoch;
			binding.PoseVersion = this._renderVersion;
		}
	}

	/** Tells listeners the rows are inactive and leaves the maps in place. */
	public Deactivate(): void {
		for ( const binding of this._byEntity.values() ) {
			this._onChange( binding.EntityId, binding, false );
		}
	}

	/** Forgets every row. The version counter keeps climbing. */
	public Clear(): void {
		this.Deactivate();
		this._byEntity.clear();
		this._bySlot.length = 0;
		this._pending.clear();
		this._epoch = 0;
		this._step = -1;
		this._renderVersion = 0;
	}
}

/** @deprecated Use FPhysicsRenderBinding. */
export type { FPhysicsRenderBinding as PhysicsRenderBinding };

/** @deprecated Use FRenderBindingRecord. */
export type { FRenderBindingRecord as RenderBindingRecord };

/** @deprecated Use CSPhysicsRenderBindings. */
export { CSPhysicsRenderBindings as PhysicsRenderBindings };
