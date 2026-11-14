// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsPose } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";

/** One entity the editor session already has a position for. */
export interface ViewportMark {
	Name: string;
	X: number;
	Y: number;
	Z: number;
}

export interface ViewportRenderer {
	Resize(width: number, height: number, ratio: number): void;
	Render(scene: ViewportScene): void;
	Dispose(): void;
}

export interface ViewportScene {
	PoseCamera(pose: CsPose, fov: number): void;
	SetAspect(aspect: number): void;
	Spawn(id: number, shape: { Kind: "Box"; Size: [number, number, number]; } | { Kind: "Sphere"; Diameter: number; }, pose: CsPose, color: [number, number, number]): void;
	SetPose(id: number, pose: CsPose): void;
	Remove(id: number): void;
	Clear(): void;
}

export interface ViewportDeps {
	Create(canvas: HTMLCanvasElement): Promise<ViewportRenderer>;
	Scene(): ViewportScene;
}

export interface ViewportCancel {
	cancelled: boolean;
}

export interface EditorView {
	Sync(marks: readonly ViewportMark[]): void;
	Stop(): void;
}

const Colors: [number, number, number][] = [
	[0.86, 0.45, 0.12],
	[0.2, 0.45, 0.86],
	[0.2, 0.65, 0.35],
	[0.75, 0.25, 0.55],
];

/** Identity rotation at a world position. */
export function PoseAt(x: number, y: number, z: number): CsPose {
	return [x, y, z, 0, 0, 0, 1];
}

/** A camera looking at the entities, written through PoseCamera. */
export function CameraPose(marks: readonly ViewportMark[]): CsPose {
	const count = Math.max(1, marks.length);
	let targetX = 0;
	let targetY = 0;
	let targetZ = 0;
	for (const mark of marks) {
		targetX += mark.X;
		targetY += mark.Y;
		targetZ += mark.Z;
	}
	targetX /= count;
	targetY /= count;
	targetZ /= count;
	let radius = 2;
	for (const mark of marks) {
		radius = Math.max(radius, Math.hypot(mark.X - targetX, mark.Y - targetY, mark.Z - targetZ) + 1.5);
	}
	const distance = radius / Math.sin(Math.PI / 6);
	const direction = Math.hypot(6, 5, 10);
	const eyeX = targetX + (6 / direction) * distance;
	const eyeY = targetY + (5 / direction) * distance;
	const eyeZ = targetZ + (10 / direction) * distance;
	const forwardX = targetX - eyeX;
	const forwardY = targetY - eyeY;
	const forwardZ = targetZ - eyeZ;
	const length = Math.hypot(forwardX, forwardY, forwardZ) || 1;
	const zx = -forwardX / length;
	const zy = -forwardY / length;
	const zz = -forwardZ / length;
	const xx = zz;
	const xy = 0;
	const xz = -zx;
	const xLength = Math.hypot(xx, xy, xz) || 1;
	const nx = xx / xLength;
	const ny = xy / xLength;
	const nz = xz / xLength;
	const yx = zy * nz - zz * ny;
	const yy = zz * nx - zx * nz;
	const yz = zx * ny - zy * nx;
	const [qx, qy, qz, qw] = QuaternionFromBasis(nx, yx, zx, ny, yy, zy, nz, yz, zz);
	return [eyeX, eyeY, eyeZ, qx, qy, qz, qw];
}

function QuaternionFromBasis(
	m00: number, m01: number, m02: number,
	m10: number, m11: number, m12: number,
	m20: number, m21: number, m22: number,
): [number, number, number, number] {
	const trace = m00 + m11 + m22;
	if (trace > 0) {
		const scale = Math.sqrt(trace + 1) * 2;
		return [(m21 - m12) / scale, (m02 - m20) / scale, (m10 - m01) / scale, 0.25 * scale];
	}
	if (m00 > m11 && m00 > m22) {
		const scale = Math.sqrt(1 + m00 - m11 - m22) * 2;
		return [0.25 * scale, (m01 + m10) / scale, (m02 + m20) / scale, (m21 - m12) / scale];
	}
	if (m11 > m22) {
		const scale = Math.sqrt(1 + m11 - m00 - m22) * 2;
		return [(m01 + m10) / scale, 0.25 * scale, (m12 + m21) / scale, (m02 - m20) / scale];
	}
	const scale = Math.sqrt(1 + m22 - m00 - m11) * 2;
	return [(m02 + m20) / scale, (m12 + m21) / scale, 0.25 * scale, (m10 - m01) / scale];
}

/**
 * Opens the editor scene on a canvas. The renderer chooses its backend.
 * A cancel flag set during Create discards the late view.
 */
export async function MountEditorViewport(
	canvas: HTMLCanvasElement,
	marks: readonly ViewportMark[],
	deps?: ViewportDeps,
	cancel?: ViewportCancel,
	hooks?: {
		observe?: (canvas: HTMLCanvasElement, onResize: () => void) => { disconnect(): void; };
		frame?: (draw: () => void) => number;
		cancelFrame?: (id: number) => void;
		ratio?: () => number;
	},
): Promise<EditorView> {
	const create = deps?.Create ?? (async (node: HTMLCanvasElement): Promise<ViewportRenderer> => {
		const { CsRenderer } = await import("../../../../CSEngine/Modules/Engine/CSRender/Source/CsRenderer");
		const { CsScene } = await import("../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene");
		const renderer = await CsRenderer.Create(node);
		return {
			Resize(width: number, height: number, ratio: number): void {
				renderer.Resize(width, height, ratio);
			},
			Render(next: ViewportScene): void {
				renderer.Render(next as InstanceType<typeof CsScene>);
			},
			Dispose(): void {
				renderer.Dispose();
			},
		};
	});
	const make = deps?.Scene ?? (async () => {
		const { CsScene } = await import("../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene");
		return new CsScene();
	});
	const renderer = await create(canvas);
	if (cancel?.cancelled) {
		renderer.Dispose();
		return { Sync(): void {}, Stop(): void {} };
	}
	const scene = await Promise.resolve(make());
	const ids = new Map<string, number>();
	let nextId = 1;
	let handle = 0;
	let stopped = false;
	const pose = (mark: ViewportMark): CsPose => PoseAt(mark.X, mark.Y, mark.Z);
	const place = (current: readonly ViewportMark[]): void => {
		scene.PoseCamera(CameraPose(current), Math.PI / 3);
		const seen = new Set<string>();
		for (const [index, mark] of current.entries()) {
			seen.add(mark.Name);
			let id = ids.get(mark.Name);
			if (id === undefined) {
				id = nextId;
				nextId += 1;
				ids.set(mark.Name, id);
				const color = Colors[index % Colors.length]!;
				const shape = index % 2 === 0
					? { Kind: "Box" as const, Size: [1, 1, 1] as [number, number, number] }
					: { Kind: "Sphere" as const, Diameter: 1 };
				scene.Spawn(id, shape, pose(mark), color);
			} else {
				scene.SetPose(id, pose(mark));
			}
		}
		for (const [name, id] of [...ids]) {
			if (!seen.has(name)) {
				ids.delete(name);
				scene.Remove(id);
			}
		}
	};
	const resize = (): void => {
		if (stopped) return;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width < 1 || height < 1) return;
		const ratio = hooks?.ratio?.() ?? (typeof devicePixelRatio === "number" ? devicePixelRatio : 1);
		renderer.Resize(width, height, ratio);
		scene.SetAspect(width / height);
	};
	const draw = (): void => {
		if (stopped) return;
		if (canvas.clientWidth >= 1 && canvas.clientHeight >= 1) renderer.Render(scene);
		handle = (hooks?.frame ?? requestAnimationFrame)(draw);
	};
	place(marks);
	const observer = (hooks?.observe ?? observeElement)(canvas, resize);
	resize();
	handle = (hooks?.frame ?? requestAnimationFrame)(draw);
	return {
		Sync(next: readonly ViewportMark[]): void {
			if (!stopped) place(next);
		},
		Stop(): void {
			if (stopped) return;
			stopped = true;
			(hooks?.cancelFrame ?? cancelAnimationFrame)(handle);
			observer.disconnect();
			scene.Clear();
			renderer.Dispose();
		},
	};
}

function observeElement(canvas: HTMLCanvasElement, onResize: () => void): { disconnect(): void; } {
	if (typeof ResizeObserver === "undefined") return { disconnect(): void {} };
	const observer = new ResizeObserver(() => onResize());
	observer.observe(canvas);
	return { disconnect: () => observer.disconnect() };
}
