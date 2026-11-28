// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SerializeLayout, type FUiLayout } from "@cse/ui";

const MaxUndo = 100;

export class CSDesignerHistory {
	private _undo: string[] = [];
	private _redo: string[] = [];
	private _gesture = false;
	private _editPending = false;

	public get CanUndo(): boolean { return this._undo.length > 0; }
	public get CanRedo(): boolean { return this._redo.length > 0; }

	public Clear(): void {
		this._undo = [];
		this._redo = [];
	}

	public BeginGesture(layout: FUiLayout): void {
		this.Record(layout);
		this._gesture = true;
	}

	public EndGesture(): void { this._gesture = false; }
	public BeginEdit(): void { this._editPending = true; }

	public EndEdit(): void {
		this._editPending = false;
		this._gesture = false;
	}

	public Record(layout: FUiLayout): void {
		if (this._gesture) return;
		if (this._editPending) {
			this._editPending = false;
			this._gesture = true;
		}
		this._undo.push(SerializeLayout(layout));
		if (this._undo.length > MaxUndo) this._undo.shift();
		this._redo = [];
	}

	public Undo(layout: FUiLayout): string | undefined {
		return this.TravelInternal(layout, this._undo, this._redo);
	}

	public Redo(layout: FUiLayout): string | undefined {
		return this.TravelInternal(layout, this._redo, this._undo);
	}

	private TravelInternal(layout: FUiLayout, from: string[], to: string[]): string | undefined {
		const snapshot = from.pop();
		if (snapshot !== undefined) to.push(SerializeLayout(layout));
		return snapshot;
	}
}

/** @deprecated Use CSDesignerHistory. */
export { CSDesignerHistory as DesignerHistory };
