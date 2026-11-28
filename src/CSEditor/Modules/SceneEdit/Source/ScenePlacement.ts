// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FTextEntity } from "./SceneText";

/** Address context of the placed copy opened by the editor. */
export class CSScenePlacement {
	private _locationId = "";
	private _instanceId = "";

	/** The selected entity's explicit id. A placed copy also carries its location and instance. */
	public Address(id: string | undefined): { LocationId?: string; InstanceId?: string; LocalId: string; } | null {
		if (!id) return null;
		if (!this._locationId) return { LocalId: id };
		return { LocationId: this._locationId, InstanceId: this._instanceId, LocalId: id };
	}

	/** Which placed copy is open. This is not written into the scene text. */
	public Placement(): { LocationId: string; InstanceId: string; } | null {
		if (!this._locationId) return null;
		return { LocationId: this._locationId, InstanceId: this._instanceId };
	}

	/** Opens this session as one placed copy. Blank or padded ids are refused. */
	public BindPlacement(locationId: string, instanceId: string): boolean {
		if (!locationId || locationId.trim() !== locationId) return false;
		if (!instanceId || instanceId.trim() !== instanceId) return false;
		this._locationId = locationId;
		this._instanceId = instanceId;
		return true;
	}

	/** Leaves the placed copy and edits the shared scene text. */
	public ClearPlacement(): void {
		this._locationId = "";
		this._instanceId = "";
	}
}

/** @deprecated Use CSScenePlacement. */
export { CSScenePlacement as ScenePlacement };

/**
 * Assigns an explicit id when this entity is placed in a world.
 * An entity that already has one keeps it. This does not run on ordinary load.
 */
export function AssignLocalId(entities: readonly FTextEntity[], entity: FTextEntity | undefined, localId: string): string {
	if (!entity) return "Select an entity first.";
	if (entity.LocalId) return entity.LocalId;
	if (!localId || localId.trim() !== localId) return "That address needs an explicit id.";
	if (entities.some((entry) => entry.LocalId === localId)) return "That address is already used.";
	entity.LocalId = localId;
	return localId;
}
