// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export const SnapTargets = [
	["increment", "Increment"], ["grid", "Grid"], ["origin", "Origin"],
	["vertex", "Vertex"], ["edge", "Edge"], ["face", "Face"],
	["volume", "Volume"], ["edge-center", "Edge center"],
	["edge-perpendicular", "Edge perpendicular"], ["face-center", "Face center"],
] as const;
export type SnapTarget = (typeof SnapTargets)[number][0];
export interface SnapOptions {
	Target: SnapTarget;
	Absolute: boolean;
	Rotate: boolean;
	Scale: boolean;
}
