// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSEditorLivePoseRequests } from "./EditorLivePoseRequests";
import type { FInspectorSnapshotValue } from "../../../../CSEngine/Core/Source/Workers/Protocol/InspectorSnapshot";

export interface FLiveInspectorTarget {
	sceneId: string;
	sourceIndex: number;
	localEntityId: string;
	componentName: string;
	managed?: true;
	field: string;
	rowKey?: string;
}

export type FLiveInspectorValue = FInspectorSnapshotValue;
export type FLiveInspectorRequest = { id: number; request: FLiveInspectorTarget; };
export type FLiveInspectorResult = { id: number; snapshot: { value: FLiveInspectorValue; } | null; };
export type FLiveInspectorField = { request: FLiveInspectorTarget; value: FLiveInspectorValue; };

/** Polls exposed fields independently of live scene poses and authored values. */
export class CSEditorLiveInspector {
	private _open = false;
	private _targets: readonly FLiveInspectorTarget[] = [];
	private _selection = "";
	private _next = 0;
	private _pending: { selection: string; index: number; } | undefined;
	private readonly _values = new Map<number, FLiveInspectorField>();
	private readonly _requests = new CSEditorLivePoseRequests(() => this._open);

	public constructor(
		private readonly _send: (request: FLiveInspectorRequest | null) => void,
		private readonly _show: (values: FLiveInspectorField[]) => void,
	) {}

	public Select(targets: readonly FLiveInspectorTarget[]): void {
		const selection = JSON.stringify(targets);
		if (selection === this._selection) return;
		this._selection = selection;
		this._targets = targets;
		this._next = 0;
		this._pending = undefined;
		this._values.clear();
		this._show([]);
		this.Poll(true);
	}

	public Start(): void {
		this._open = true;
		this.Poll(true);
	}

	public Stop(): void {
		this._open = false;
		this._requests.Reset();
		this._pending = undefined;
		this._next = 0;
		this._values.clear();
		this._send(null);
		this._show([]);
	}

	public Receive(result: FLiveInspectorResult): void {
		if (!this._requests.Accept(result.id)) return;
		const pending = this._pending;
		this._pending = undefined;
		if (pending?.selection === this._selection) {
			const { index } = pending;
			if (result.snapshot) this._values.set(index, { request: this._targets[index]!, value: result.snapshot.value });
			else this._values.delete(index);
			this._show([...this._values.values()]);
		}
		this.Poll(false);
	}

	private Poll(immediate: boolean): void {
		if (!this._targets.length) return;
		this._requests.Request(immediate, ({ id }) => {
			const index = this._next;
			const target = this._targets[index];
			if (!target) {
				this._requests.Accept(id);
				return;
			}
			this._next = (index + 1) % this._targets.length;
			this._pending = { selection: this._selection, index };
			this._send({ id, request: target });
		});
	}
}
