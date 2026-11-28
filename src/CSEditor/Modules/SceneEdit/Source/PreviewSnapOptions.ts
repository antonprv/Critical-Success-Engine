// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export const SnapTargets = [
	["increment", "Increment"], ["grid", "Grid"], ["origin", "Origin"],
	["vertex", "Vertex"], ["edge", "Edge"], ["face", "Face"],
	["volume", "Volume"], ["edge-center", "Edge center"],
	["edge-perpendicular", "Edge perpendicular"], ["face-center", "Face center"],
] as const;
export type FPreviewSnapTarget = (typeof SnapTargets)[number][0];
export interface FPreviewSnapOptions {
	Target: FPreviewSnapTarget;
	Absolute: boolean;
	Rotate: boolean;
	Scale: boolean;
}

/** @deprecated Use FPreviewSnapOptions. */
export type { FPreviewSnapOptions as SnapOptions };

/** @deprecated Use FPreviewSnapTarget. */
export type { FPreviewSnapTarget as SnapTarget };
