// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsPose } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";
import type { GizmoMode, PreviewControls, PreviewEdit } from "./PreviewGizmo";
import { Quat } from "../../../../CSEngine/Core/Source/Engine/Math/Quat";
import { Vec3 } from "../../../../CSEngine/Core/Source/Engine/Math/Vec3";

/** One entity the editor session already has a position for. */
export interface ViewportMark {
	Name: string;
	Parent?: string;
	X: number;
	Y: number;
	Z: number;
	/** Present only when the session recorded a box extent. */
	Size?: [number, number, number];
	Color?: [number, number, number];
	Rotation?: [number, number, number, number];
	CanRotate?: boolean;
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
	Configure?(name: string, mode: GizmoMode, local: boolean, snap?: boolean): void;
	Frame?(selectionOnly: boolean): void;
	Pick?(event: MouseEvent): string;
	/** Yaw and pitch, in radians, around the session center. */
	Orbit(yaw: number, pitch: number): void;
	/** Moves the look target along the camera's right and up axes. */
	Pan(right: number, up: number): void;
	/** Multiplies the distance to the look target. */
	Zoom(factor: number): void;
	Stop(): void;
}

const IdleView: EditorView = {
	Sync(): void {},
	Orbit(): void {},
	Pan(): void {},
	Zoom(): void {},
	Stop(): void {},
};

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

interface CameraRig {
	targetX: number;
	targetY: number;
	targetZ: number;
	yaw: number;
	pitch: number;
	distance: number;
}

/** A camera looking at the entities, written through PoseCamera. */
export function CameraPose(marks: readonly ViewportMark[]): CsPose {
	return PoseOf(Frame(marks));
}

function Frame(marks: readonly ViewportMark[]): CameraRig {
	const center = Centroid(marks);
	let radius = 2;
	for (const mark of marks) {
		radius = Math.max(radius, Math.hypot(mark.X - center.x, mark.Y - center.y, mark.Z - center.z) + 1.5);
	}
	const direction = Math.hypot(6, 5, 10);
	return {
		targetX: center.x,
		targetY: center.y,
		targetZ: center.z,
		yaw: Math.atan2(6 / direction, 10 / direction),
		pitch: Math.asin(5 / direction),
		distance: radius / Math.sin(Math.PI / 6),
	};
}

function Centroid(marks: readonly ViewportMark[]): { x: number; y: number; z: number; } {
	const count = Math.max(1, marks.length);
	let x = 0;
	let y = 0;
	let z = 0;
	for (const mark of marks) {
		x += mark.X;
		y += mark.Y;
		z += mark.Z;
	}
	return { x: x / count, y: y / count, z: z / count };
}

function PoseOf(rig: CameraRig): CsPose {
	const cp = Math.cos(rig.pitch);
	const sp = Math.sin(rig.pitch);
	const cy = Math.cos(rig.yaw);
	const sy = Math.sin(rig.yaw);
	const eyeX = rig.targetX + rig.distance * cp * sy;
	const eyeY = rig.targetY + rig.distance * sp;
	const eyeZ = rig.targetZ + rig.distance * cp * cy;
	const forwardX = rig.targetX - eyeX;
	const forwardY = rig.targetY - eyeY;
	const forwardZ = rig.targetZ - eyeZ;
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
	controls?: PreviewControls,
): Promise<EditorView> {
	const Gizmo = controls ? (await import("./PreviewGizmo")).PreviewGizmo : undefined;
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
		return IdleView;
	}
	const scene = await Promise.resolve(make());
	const ids = new Map<string, number>();
	const sizes = new Map<string, string>();
	let currentMarks = marks;
	let nextId = 1;
	let handle = 0;
	let stopped = false;
	let held = false;
	let selected = "";
	let rig = Frame(marks);
	const aim = (current: readonly ViewportMark[]): void => {
		if (!held) rig = Frame(current);
		else {
			const center = Centroid(current);
			rig = { ...rig, targetX: center.x, targetY: center.y, targetZ: center.z };
		}
		scene.PoseCamera(PoseOf(rig), Math.PI / 3);
	};
	const pose = (mark: ViewportMark): CsPose => [mark.X, mark.Y, mark.Z, ...(mark.Rotation ?? [0, 0, 0, 1] as const)];
	const colorOf = (mark: ViewportMark, index: number): [number, number, number] =>
		mark.Color ?? Colors[index % Colors.length]!;
	function showEdit(edit?: PreviewEdit): void {
		const edited = edit && currentMarks.find((mark) => mark.Name === edit.Name);
		const moved = new Set<string>();
		if (edited && (edit.Position || edit.Rotation)) {
			moved.add(edited.Name);
			for (let before = 0; before !== moved.size;) {
				before = moved.size;
				for (const mark of currentMarks) if (mark.Parent && moved.has(mark.Parent)) moved.add(mark.Name);
			}
		}
		const pivot = edited ? new Vec3(edited.X, edited.Y, edited.Z) : new Vec3();
		const target = edit?.Position ? Vec3.FromTuple(edit.Position) : pivot;
		const turn = edit?.Rotation
			? Quat.FromTuple(edit.Rotation).Mul(Quat.FromTuple(edited?.Rotation ?? [0, 0, 0, 1]).Inverse())
			: Quat.Identity();
		for (const [index, mark] of currentMarks.entries()) {
			const id = ids.get(mark.Name);
			if (id === undefined) continue;
			const next = edit?.Name === mark.Name ? edit : undefined;
			const size = next?.Size ?? mark.Size;
			const original = pose(mark);
			const changed = moved.has(mark.Name);
			const position = changed ? turn.Rotate(new Vec3(mark.X, mark.Y, mark.Z).Sub(pivot)).Add(target).ToTuple() : original.slice(0, 3);
			const rotation = changed ? turn.Mul(Quat.FromTuple(mark.Rotation ?? [0, 0, 0, 1])).Normalized().ToTuple() : original.slice(3);
			const nextPose: CsPose = [position[0]!, position[1]!, position[2]!, rotation[0]!, rotation[1]!, rotation[2]!, rotation[3]!];
			if (size && sizes.get(mark.Name) !== size.join(",")) {
				scene.Spawn(id, { Kind: "Box", Size: size }, nextPose, colorOf(mark, index));
				sizes.set(mark.Name, size.join(","));
			} else scene.SetPose(id, nextPose);
		}
	}
	const gizmo = controls && Gizmo ? new Gizmo(canvas, controls, showEdit) : undefined;
	const place = (current: readonly ViewportMark[]): void => {
		if (!gizmo || ids.size === 0 || current.length !== ids.size || current.some((mark) => !ids.has(mark.Name))) aim(current);
		currentMarks = current;
		const seen = new Set<string>();
		for (const [index, mark] of current.entries()) {
			seen.add(mark.Name);
			let id = ids.get(mark.Name);
			if (id === undefined || sizes.get(mark.Name) !== (mark.Size?.join(",") ?? (index % 2 === 0 ? "box" : "sphere"))) {
				id ??= nextId++;
				ids.set(mark.Name, id);
				sizes.set(mark.Name, mark.Size?.join(",") ?? (index % 2 === 0 ? "box" : "sphere"));
				const color = colorOf(mark, index);
				const shape = mark.Size
					? { Kind: "Box" as const, Size: mark.Size }
					: index % 2 === 0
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
				sizes.delete(name);
				scene.Remove(id);
			}
		}
		gizmo?.Sync(current);
		gizmo?.Camera(PoseOf(rig));
	};
	const resize = (): void => {
		if (stopped) return;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width < 1 || height < 1) return;
		const ratio = hooks?.ratio?.() ?? (typeof devicePixelRatio === "number" ? devicePixelRatio : 1);
		renderer.Resize(width, height, ratio);
		scene.SetAspect(width / height);
		gizmo?.Camera(PoseOf(rig));
	};
	const draw = (): void => {
		if (stopped) return;
		if (canvas.clientWidth >= 1 && canvas.clientHeight >= 1) renderer.Render(scene);
		handle = (hooks?.frame ?? requestAnimationFrame)(draw);
	};
	const apply = (): void => {
		if (!stopped) scene.PoseCamera(PoseOf(rig), Math.PI / 3);
		gizmo?.Camera(PoseOf(rig));
	};
	const unlisten = listen(canvas, {
		orbit(yaw: number, pitch: number): void {
			held = true;
			rig = { ...rig, yaw: rig.yaw + yaw, pitch: Math.min(1.2, Math.max(-1.2, rig.pitch + pitch)) };
			apply();
		},
		pan(right: number, up: number): void {
			held = true;
			const cp = Math.cos(rig.pitch);
			const sp = Math.sin(rig.pitch);
			const cy = Math.cos(rig.yaw);
			const sy = Math.sin(rig.yaw);
			const rx = cy;
			const rz = -sy;
			const ux = -sp * sy;
			const uy = cp;
			const uz = -sp * cy;
			rig = {
				...rig,
				targetX: rig.targetX + rx * right + ux * up,
				targetY: rig.targetY + uy * up,
				targetZ: rig.targetZ + rz * right + uz * up,
			};
			apply();
		},
		zoom(factor: number): void {
			held = true;
			rig = { ...rig, distance: Math.min(10000, Math.max(0.5, rig.distance * factor)) };
			apply();
		},
	}, gizmo);
	place(marks);
	const observer = (hooks?.observe ?? observeElement)(canvas, resize);
	resize();
	handle = (hooks?.frame ?? requestAnimationFrame)(draw);
	return {
		Sync(next: readonly ViewportMark[]): void {
			if (!stopped) place(next);
		},
		Configure(name, mode, local, snap): void {
			if (stopped) return;
			selected = name;
			gizmo?.Configure(name, mode, local, snap);
		},
		Pick(event): string { return stopped ? "" : gizmo?.Pick(event) ?? ""; },
		Frame(selectionOnly): void {
			if (stopped) return;
			const targets = selectionOnly ? currentMarks.filter((mark) => mark.Name === selected) : currentMarks;
			if (targets.length === 0) return;
			const center = Centroid(targets);
			let radius = 0.5;
			for (const mark of targets) {
				const extent = Math.hypot(...(mark.Size ?? [1, 1, 1])) / 2;
				const offset = Math.hypot(mark.X - center.x, mark.Y - center.y, mark.Z - center.z);
				radius = Math.max(radius, offset + extent);
			}
			const aspect = Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight);
			const halfFov = Math.atan(Math.tan(Math.PI / 6) * Math.min(1, aspect));
			held = true;
			rig = { ...rig, targetX: center.x, targetY: center.y, targetZ: center.z, distance: 1.2 * radius / Math.sin(halfFov) };
			gizmo?.Cancel();
			apply();
		},
		Orbit(yaw: number, pitch: number): void {
			if (!stopped) unlisten.orbit(yaw, pitch);
		},
		Pan(right: number, up: number): void {
			if (!stopped) unlisten.pan(right, up);
		},
		Zoom(factor: number): void {
			if (!stopped) unlisten.zoom(factor);
		},
		Stop(): void {
			if (stopped) return;
			stopped = true;
			(hooks?.cancelFrame ?? cancelAnimationFrame)(handle);
			observer.disconnect();
			unlisten.disconnect();
			controls?.Overlay.replaceChildren();
			scene.Clear();
			renderer.Dispose();
		},
	};
}

function listen(
	canvas: HTMLCanvasElement,
	change: { orbit(yaw: number, pitch: number): void; pan(right: number, up: number): void; zoom(factor: number): void; },
	gizmo?: import("./PreviewGizmo").PreviewGizmo,
): { disconnect(): void; orbit(yaw: number, pitch: number): void; pan(right: number, up: number): void; zoom(factor: number): void; } {
	const api = {
		disconnect(): void {},
		orbit: change.orbit,
		pan: change.pan,
		zoom: change.zoom,
	};
	if (typeof canvas.addEventListener !== "function") return api;
	let drag: { x: number; y: number; mode: "orbit" | "pan" | "gizmo"; moved: boolean; pick: boolean; } | null = null;
	const down = (event: PointerEvent): void => {
		if (drag) return;
		canvas.setPointerCapture?.(event.pointerId);
		const orbit = event.button === 0 && !event.shiftKey;
		drag = { x: event.clientX, y: event.clientY, mode: gizmo?.Begin(event) ? "gizmo" : orbit ? "orbit" : "pan", moved: false, pick: orbit && !event.altKey };
	};
	const move = (event: PointerEvent): void => {
		if (!drag) return;
		const dx = event.clientX - drag.x;
		const dy = event.clientY - drag.y;
		if (gizmo && !drag.moved && Math.hypot(dx, dy) < 3) return;
		drag = { ...drag, x: event.clientX, y: event.clientY, moved: true };
		if (drag.mode === "gizmo") gizmo?.Drag(event);
		else if (drag.mode === "orbit") change.orbit(dx * 0.005, dy * 0.005);
		else change.pan(-dx * 0.01, dy * 0.01);
	};
	const up = (event: PointerEvent): void => {
		const finished = drag;
		drag = null;
		if (finished?.mode === "gizmo") gizmo?.End();
		else if (finished?.pick && !finished.moved) gizmo?.Pick(event);
	};
	const abort = (): void => { drag = null; gizmo?.Cancel(); };
	const wheel = (event: WheelEvent): void => {
		event.preventDefault();
		if (drag?.mode === "gizmo") return;
		change.zoom(event.deltaY > 0 ? 1.1 : 0.9);
	};
	const key = (event: KeyboardEvent): void => {
		if (event.key === "Escape" && drag) {
			event.preventDefault();
			event.stopPropagation();
			abort();
			return;
		}
		const panKey = event.shiftKey;
		if (event.key === "ArrowLeft") { event.preventDefault(); panKey ? change.pan(-0.5, 0) : change.orbit(0.08, 0); }
		else if (event.key === "ArrowRight") { event.preventDefault(); panKey ? change.pan(0.5, 0) : change.orbit(-0.08, 0); }
		else if (event.key === "ArrowUp") { event.preventDefault(); panKey ? change.pan(0, 0.5) : change.orbit(0, -0.08); }
		else if (event.key === "ArrowDown") { event.preventDefault(); panKey ? change.pan(0, -0.5) : change.orbit(0, 0.08); }
		else if (event.key === "-" || event.key === "_") { event.preventDefault(); change.zoom(1.1); }
		else if (event.key === "+" || event.key === "=") { event.preventDefault(); change.zoom(0.9); }
	};
	const menu = (event: Event): void => event.preventDefault();
	canvas.addEventListener("pointerdown", down);
	canvas.addEventListener("pointermove", move);
	canvas.addEventListener("pointerup", up);
	canvas.addEventListener("pointercancel", abort);
	canvas.addEventListener("lostpointercapture", abort);
	canvas.addEventListener("wheel", wheel, { passive: false });
	canvas.addEventListener("keydown", key);
	canvas.addEventListener("contextmenu", menu);
	api.disconnect = () => {
		canvas.removeEventListener("pointerdown", down);
		canvas.removeEventListener("pointermove", move);
		canvas.removeEventListener("pointerup", up);
		canvas.removeEventListener("pointercancel", abort);
		canvas.removeEventListener("lostpointercapture", abort);
		canvas.removeEventListener("wheel", wheel);
		canvas.removeEventListener("keydown", key);
		canvas.removeEventListener("contextmenu", menu);
	};
	return api;
}

function observeElement(canvas: HTMLCanvasElement, onResize: () => void): { disconnect(): void; } {
	if (typeof ResizeObserver === "undefined") return { disconnect(): void {} };
	const observer = new ResizeObserver(() => onResize());
	observer.observe(canvas);
	return { disconnect: () => observer.disconnect() };
}
