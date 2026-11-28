// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { VNode } from "vue";
import { CSControlBase } from "../Core/ControlBase";

export type FSplitAxis = "horizontal" | "vertical";

export type FSplitEvents = { weights: [weights: number[]]; };

const MinShare = 0.08;

/** A closed or hidden child leaves its space. A child with no controller stays. */
export function PanelShown(controller: object | null): boolean {
	if (controller === null) return true;
	const hideable = controller as { Visible?: boolean; Closed?: boolean; };
	return hideable.Closed !== true && hideable.Visible !== false;
}

/** Vue hands a slot's children as one fragment. Anything else is already one node. */
export function SlotNodes(nodes: readonly VNode[]): VNode[] {
	return nodes.flatMap((vnode) => typeof vnode.type === "symbol" && Array.isArray(vnode.children) ? vnode.children as VNode[] : [vnode]);
}

/** One number per child. Missing or empty input shares the space evenly. */
export function SplitWeights(raw: unknown, count: number): number[] {
	const given = Array.isArray(raw) ? raw.filter((value): value is number => typeof value === "number" && value > 0) : [];
	const weights = given.slice(0, count);
	while (weights.length < count) weights.push(1);
	return weights;
}

/**
 * Moves the sash between `index` and the next child. `share` is how much of that pair the first side keeps
 * (0 to 1). The pair's total stays put, so the other panels do not move.
 */
export function DragWeights(weights: readonly number[], left: number, right: number, share: number): number[] {
	const next = weights.slice();
	const sum = (next[left] ?? 1) + (next[right] ?? 1);
	const clamped = Math.min(1 - MinShare, Math.max(MinShare, share));
	next[left] = sum * clamped;
	next[right] = sum - next[left]!;
	return next;
}

/** A row or column of panels. Dragging a sash changes only the two sides it touches. */
export class CSSplitController extends CSControlBase<FSplitEvents> {
	public Axis: FSplitAxis;
	private _weights: number[];

	public constructor(axis: FSplitAxis, weights: number[]) {
		super();
		this.Axis = axis;
		this._weights = weights;
	}

	public get Weights(): readonly number[] { return this._weights; }

	public SetWeights(weights: readonly number[]): void {
		this._weights = weights.slice();
		this.EmitProtected("weights", this._weights);
	}

	public MoveSash(left: number, right: number, share: number): void {
		this.SetWeights(DragWeights(this._weights, left, right, share));
	}
}

/** @deprecated Use FSplitEvents. */
export type { FSplitEvents as SplitEvents };

/** @deprecated Use FSplitAxis. */
export type { FSplitAxis as SplitAxis };

export { CSSplitController as SplitController };
