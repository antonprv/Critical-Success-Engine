// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Box3, PerspectiveCamera, Quaternion, Ray, Raycaster, Sphere, Vector2, Vector3 } from "three/webgpu";
import type { CsPose } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";
import type { FViewportMark } from "./EditorViewport";
import { SnapPoint } from "./PreviewSnap";
import type { FPreviewSnapOptions } from "./PreviewSnapOptions";

type FPreviewVectorTuple = [number, number, number];
type FPreviewRotationTuple = [number, number, number, number];
type FPreviewTransformMode = "move" | "rotate" | "scale";
export type FPreviewGizmoMode = FPreviewTransformMode | "select" | "freeflow";
export interface FPreviewEdit { Name: string; Position?: FPreviewVectorTuple; Rotation?: FPreviewRotationTuple; Size?: FPreviewVectorTuple; Scale?: FPreviewVectorTuple; }
export interface IPreviewControls {
	Overlay: SVGSVGElement;
	Select(name: string): void;
	Commit(edit: FPreviewEdit): void;
	Feedback?(message: string): void;
	AnimationsChanged?(): void;
}

const Colors = ["#f05e63", "#76dc62", "#519dff"];
// Axis order is Blender X/Y/Z. The preview renderer still consumes legacy poses.
const Directions = [new Vector3(1, 0, 0), new Vector3(0, 0, -1), new Vector3(0, 1, 0)];
const ExtentAxes = [0, 2, 1] as const;
const Position = (mark: FViewportMark): Vector3 => new Vector3(mark.X, mark.Y, mark.Z);
const CanScale = (mark: FViewportMark): boolean => mark.Size !== undefined || mark.Scale !== undefined;
const Orientation = (mark: FViewportMark): Quaternion => new Quaternion(...(mark.Rotation ?? [0, 0, 0, 1]));

function Hull(points: Vector2[]): Vector2[] {
	const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y);
	const chain = (ordered: readonly Vector2[]): Vector2[] => {
		const side: Vector2[] = [];
		for (const point of ordered) {
			while (side.length > 1) {
				const a = side[side.length - 2]!;
				const b = side[side.length - 1]!;
				if ((b.x - a.x) * (point.y - a.y) > (b.y - a.y) * (point.x - a.x)) break;
				side.pop();
			}
			side.push(point);
		}
		return side.slice(0, -1);
	};
	return [...chain(sorted), ...chain([...sorted].reverse())];
}

/** Pointer rays and a screen-space overlay share the viewport's current pose and projection. */
export class CSPreviewGizmo {
	private readonly _camera = new PerspectiveCamera(60, 1, 0.05, 15000);
	private readonly _caster = new Raycaster();
	private _marks: readonly FViewportMark[] = [];
	private _selected = "";
	private _mode: FPreviewGizmoMode = "move";
	private _local = false;
	private _snap = false;
	private _snapOptions: FPreviewSnapOptions = { Target: "increment", Absolute: false, Rotate: false, Scale: false };
	private _pointer: { x: number; y: number; precision?: boolean; invertSnap?: boolean } | undefined;
	private _free: { mark: FViewportMark; mode: FPreviewTransformMode; start: Vector2; last: Vector2; delta: Vector2; axis: number; plane: boolean; local: boolean; input: string; trackball: boolean; edit?: FPreviewEdit } | undefined;
	private _drag: { mark: FViewportMark; axis: number; direction: Vector3; start: Vector2; tangent: Vector2; gain: number; edit?: FPreviewEdit } | undefined;

	public constructor(private readonly _canvas: HTMLCanvasElement, private readonly _controls: IPreviewControls, private readonly _preview: (edit?: FPreviewEdit) => void) {}

	public Camera(pose: CsPose, fov = Math.PI / 3): void {
		this._camera.position.set(pose[0], pose[1], pose[2]);
		this._camera.quaternion.set(pose[3], pose[4], pose[5], pose[6]);
		this._camera.aspect = this._canvas.clientWidth / Math.max(1, this._canvas.clientHeight);
		this._camera.fov = fov * 180 / Math.PI;
		this._camera.updateProjectionMatrix();
		this._camera.updateMatrixWorld();
		this.DrawInternal();
	}

	public Sync(marks: readonly FViewportMark[]): void {
		this._marks = marks;
		this.Cancel();
	}

	public Configure(name: string, mode: FPreviewGizmoMode, local: boolean, snap = false, options?: FPreviewSnapOptions): void {
		const changed = name !== this._selected || mode !== this._mode || local !== this._local;
		this._selected = name;
		this._mode = mode;
		this._local = local;
		this._snap = snap;
		if (options) this._snapOptions = options;
		if (changed) this.Cancel();
		else if (this._free && this._pointer) this.FreePointer(this._pointer);
	}

	public get FreeActive(): boolean { return this._free !== undefined; }

	public FreeKey(event: KeyboardEvent): boolean {
		if (this._mode !== "freeflow" || event.ctrlKey || event.metaKey || event.altKey) return false;
		const key = /^Key[A-Z]$/.test(event.code) ? event.code.at(-1)!.toLowerCase() : event.key.toLowerCase();
		const mode = key === "g" ? "move" : key === "r" ? "rotate" : key === "s" ? "scale" : undefined;
		if (!this._free && mode) {
			const mark = this._marks.find((entry) => entry.Name === this._selected);
			if (!mark || (mode === "scale" && !CanScale(mark)) || (mode === "rotate" && mark.CanRotate === false)) return false;
			const rect = this._canvas.getBoundingClientRect();
			const pointer = this._pointer ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
			this._pointer = pointer;
			const start = new Vector2(pointer.x, pointer.y);
			this._free = { mark, mode, start, last: start.clone(), delta: new Vector2(), axis: -1, plane: false, local: this._local, input: "", trackball: false };
			this._controls.Feedback?.(mode === "move" ? "Move" : mode === "rotate" ? "Rotate" : "Scale");
			return true;
		}
		const free = this._free;
		if (!free) return false;
		if (key === "escape") this.Cancel();
		else if (key === "enter") this.End();
		else if (mode) {
			if (event.repeat || (mode === "scale" && !CanScale(free.mark)) || (mode === "rotate" && free.mark.CanRotate === false)) return true;
			free.trackball = mode === "rotate" && free.mode === "rotate" && !free.trackball;
			free.mode = mode;
			free.input = "";
		}
		else if (key === "x" || key === "y" || key === "z") {
			if (event.repeat) return true;
			const axis = "xyz".indexOf(key);
			if (free.axis === axis && free.plane === event.shiftKey) {
				if (free.local !== this._local) free.axis = -1;
				free.local = !free.local;
			} else {
				free.axis = axis;
				free.plane = event.shiftKey;
			}
			free.trackball = false;
		} else if (/^[0-9.\-]$/.test(key)) free.input += key;
		else if (key === "backspace") free.input = free.input.slice(0, -1);
		else return false;
		if (this._free && this._pointer) this.FreePointer(this._pointer);
		return true;
	}

	public FreePointer(pointer: { x: number; y: number; precision?: boolean; invertSnap?: boolean }): void {
		this._pointer = pointer;
		const free = this._free;
		if (!free) return;
		const { mark, axis, plane, local, mode } = free;
		const start = Position(mark);
		const orientation = Orientation(mark);
		const sensitivity = pointer.precision ? 0.1 : 1;
		free.delta.x += (pointer.x - free.last.x) * sensitivity;
		free.delta.y += (pointer.y - free.last.y) * sensitivity;
		free.last.set(pointer.x, pointer.y);
		const { x: dx, y: dy } = free.delta;
		const view = this._camera.quaternion;
		const normal = new Vector3(0, 0, 1).applyQuaternion(view);
		const basis = Directions.map((direction) => local ? direction.clone().applyQuaternion(orientation) : direction.clone());
		const direction = basis[axis] ?? normal;
		const raw = free.input && Number.isFinite(Number(free.input)) ? Number(free.input) : undefined;
		const bounds = this._canvas.getBoundingClientRect();
		const center = this.ProjectInternal(start)?.add(new Vector2(bounds.left, bounds.top)) ?? free.start;
		const initial = free.start.clone().sub(center);
		const current = initial.clone().add(new Vector2(dx, dy));
		const options = this._snapOptions;
		const enabled = this._snap !== Boolean(pointer.invertSnap) && (mode === "move" || (mode === "rotate" ? options.Rotate : options.Scale));
		const round = (value: number, step: number): number => enabled && raw === undefined ? Math.round(value / step) * step : value;
		if (mode === "move") {
			const depth = Math.max(this._camera.near, -start.clone().applyMatrix4(this._camera.matrixWorldInverse).z);
			const units = 2 * depth * Math.tan(this._camera.fov * Math.PI / 360) / Math.max(1, this._canvas.clientHeight);
			const motion = new Vector2(dx * units, -dy * units);
			const delta = axis < 0 ? new Vector3(motion.x, motion.y, 0).applyQuaternion(view)
				: this.ConstrainedMoveInternal(motion, plane ? basis.filter((_value, index) => index !== axis) : [direction]);
			if (raw !== undefined) {
				if (axis >= 0 && !plane) delta.copy(direction).multiplyScalar(raw);
				else if (delta.lengthSq()) delta.normalize().multiplyScalar(raw);
			} else if (enabled) {
				if (options.Target === "increment" || options.Target === "grid") {
					const axes = axis < 0 ? basis : plane ? basis.filter((_value, index) => index !== axis) : [direction];
					const projected = new Vector3();
					for (const vector of axes) {
						const base = options.Target === "grid" || options.Absolute ? start.dot(vector) : 0;
						projected.addScaledVector(vector, round(base + delta.dot(vector), pointer.precision ? 0.1 : 1) - base);
					}
					delta.copy(projected);
				} else {
					const cursor = new Vector2(pointer.x - bounds.left, pointer.y - bounds.top);
					const point = SnapPoint(options.Target, this._marks, mark, this._camera, cursor, Math.max(1, bounds.width), Math.max(1, bounds.height));
					if (point) {
						delta.copy(point).sub(start);
						if (axis >= 0) {
							const along = delta.dot(direction);
							if (plane) delta.addScaledVector(direction, -along);
							else delta.copy(direction).multiplyScalar(along);
						}
					}
				}
			}
			free.edit = { Name: mark.Name, Position: start.add(delta).toArray() };
		} else if (mode === "rotate") {
			const step = Math.PI / (pointer.precision ? 180 : 36);
			const radialAngle = Math.atan2(initial.y * current.x - initial.x * current.y, initial.dot(current));
			const angle = raw === undefined
				? round(free.trackball || initial.lengthSq() < 64 ? dx * 0.01 : radialAngle * (direction.dot(normal) < 0 ? -1 : 1), step)
				: raw * Math.PI / 180;
			const turn = free.trackball && axis < 0 && raw === undefined
				? new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0).applyQuaternion(view), angle)
					.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0).applyQuaternion(view), round(dy * 0.01, step)))
				: new Quaternion().setFromAxisAngle(direction, angle);
			free.edit = { Name: mark.Name, Rotation: turn.multiply(orientation).normalize().toArray() };
		} else {
			const radius = initial.length();
			const factor = Math.max(0.001, raw ?? round(1 + (current.length() - radius) / Math.max(24, radius), 0.1));
			const factors = Directions.map((_direction, index) => axis < 0 || (index === axis) !== plane ? factor : 1);
			const runtimeFactors = new Vector3(factors[0], factors[2], factors[1]);
			const basis = mark.Size ?? mark.Scale;
			if (!basis) return;
			const size = basis.map((length, index) => {
				if (local || axis < 0) return length * runtimeFactors.getComponent(index);
				const worldAxis = new Vector3().setComponent(index, 1).applyQuaternion(orientation);
				return length * worldAxis.multiply(runtimeFactors).length();
			}) as FPreviewVectorTuple;
			free.edit = mark.Size ? { Name: mark.Name, Size: size } : { Name: mark.Name, Scale: size };
		}
		this._preview(free.edit);
		this.DrawInternal(free.edit);
		const label = mode === "move" ? "Move" : mode === "rotate" ? (free.trackball ? "Trackball rotation" : "Rotate") : "Scale";
		const constraint = axis < 0 ? "" : `${local ? "Local" : "World"} ${plane ? ["YZ", "XZ", "XY"][axis] : "XYZ"[axis]}`;
		this._controls.Feedback?.([label, constraint, free.input].filter(Boolean).join(" · "));
	}

	public Pick(event: MouseEvent): string {
		const point = this.PointInternal(event);
		const rect = this._canvas.getBoundingClientRect();
		this._caster.setFromCamera(new Vector2(2 * point.x / rect.width - 1, 1 - 2 * point.y / rect.height), this._camera);
		const ray = this._caster.ray;
		let distance = Infinity;
		let picked = "";
		for (const [index, mark] of this._marks.entries()) {
			const inverse = Orientation(mark).invert();
			const local = new Ray(ray.origin.clone().sub(Position(mark)).applyQuaternion(inverse), ray.direction.clone().applyQuaternion(inverse));
			const hit = new Vector3();
			const size = mark.ModelBounds?.Size ?? mark.Size ?? (index % 2 === 0 ? [1, 1, 1] : undefined);
			const half = size ? new Vector3(...size).multiplyScalar(0.5) : undefined;
			const center = new Vector3(...(mark.ModelBounds?.Center ?? [0, 0, 0]));
			const intersection = half
				? local.intersectBox(new Box3(center.clone().sub(half), center.clone().add(half)), hit)
				: local.intersectSphere(new Sphere(new Vector3(), 0.5), hit);
			if (!intersection) continue;
			const depth = hit.distanceTo(local.origin);
			if (depth < distance) { distance = depth; picked = mark.Name; }
		}
		this._controls.Select(picked);
		return picked;
	}

	public Begin(event: PointerEvent): boolean {
		if (event.button !== 0 || event.altKey || event.shiftKey) return false;
		const mark = this._marks.find((item) => item.Name === this._selected);
		if (!mark || !this.EligibleInternal(mark)) return false;
		const point = this.PointInternal(event);
		const center = this.ProjectInternal(Position(mark));
		if (!center) return false;
		let nearest = 9;
		for (const [axis, direction] of this.AxesInternal(mark).entries()) {
			const path = this.HandleInternal(mark, direction);
			if (!path.length || (this._mode !== "rotate" && point.distanceTo(center) < 12)) continue;
			for (let i = 1; i < path.length; i++) {
				const a = path[i - 1]!;
				const edge = path[i]!.clone().sub(a);
				const length = edge.length();
				if (length < 0.1) continue;
				const tangent = edge.divideScalar(length);
				const along = Math.max(0, Math.min(length, point.clone().sub(a).dot(tangent)));
				const distance = a.clone().addScaledVector(tangent, along).distanceTo(point);
				if (distance >= nearest) continue;
				nearest = distance;
				const gain = this._mode === "rotate" ? 1 / Math.max(24, center.distanceTo(point)) : this.RadiusInternal(mark) / length;
				this._drag = { mark, axis, direction, start: point, tangent, gain };
			}
		}
		return this._drag !== undefined;
	}

	public Drag(event: PointerEvent): void {
		const drag = this._drag;
		if (!drag) return;
		const delta = this.PointInternal(event).sub(drag.start).dot(drag.tangent) * drag.gain;
		const extentAxis = ExtentAxes[drag.axis]!;
		const basis = drag.mark.Size ?? drag.mark.Scale;
		const step = this._mode === "move" ? 1 : this._mode === "rotate" ? Math.PI / 12 : (basis?.[extentAxis] ?? 1) * 0.25;
		const movement = this._mode === "scale" ? 2 * delta : delta;
		const amount = this._snap && step > 0 ? Math.sign(movement) * Math.round(Math.abs(movement) / step) * step : movement;
		if (amount === 0) {
			if (drag.edit) {
				delete drag.edit;
				this._preview();
				this.DrawInternal();
			}
			return;
		}
		if (this._mode === "move") {
			const position = Position(drag.mark).addScaledVector(drag.direction, amount).toArray();
			for (let i = 0; i < 3; i++) {
				if (Math.abs(drag.direction.getComponent(i)) > 1e-10) position[i] = Number(position[i]!.toFixed(6));
			}
			drag.edit = { Name: drag.mark.Name, Position: position };
		} else if (this._mode === "rotate") {
			const turn = new Quaternion().setFromAxisAngle(drag.direction, amount);
			drag.edit = { Name: drag.mark.Name, Rotation: turn.multiply(Orientation(drag.mark)).normalize().toArray() };
		} else {
			const current = drag.mark.Size ?? drag.mark.Scale;
			if (!current) return;
			const size: FPreviewVectorTuple = [...current];
			const original = size[extentAxis];
			size[extentAxis] = Number(Math.max(Math.min(0.1, original), original + amount).toFixed(6));
			drag.edit = drag.mark.Size ? { Name: drag.mark.Name, Size: size } : { Name: drag.mark.Name, Scale: size };
		}
		this._preview(drag.edit);
		this.DrawInternal(drag.edit);
	}

	public End(): void {
		const edit = this._free?.edit ?? this._drag?.edit;
		this.Cancel();
		if (edit) this._controls.Commit(edit);
	}

	public Cancel(): void {
		const editing = this._drag?.edit !== undefined || this._free?.edit !== undefined;
		this._drag = undefined;
		if (this._free) this._controls.Feedback?.("");
		this._free = undefined;
		if (editing) this._preview();
		this.DrawInternal();
	}

	private EligibleInternal(mark: FViewportMark): boolean {
		if (this._mode === "select" || this._mode === "freeflow") return false;
		if (this._mode === "scale") return CanScale(mark);
		if (this._mode === "rotate") return mark.CanRotate !== false;
		return true;
	}

	private AxesInternal(mark: FViewportMark): Vector3[] {
		return Directions.map((direction) => this._local || this._mode === "scale"
			? direction.clone().applyQuaternion(Orientation(mark)) : direction.clone());
	}

	private ConstrainedMoveInternal(motion: Vector2, axes: readonly Vector3[]): Vector3 {
		const inverseView = this._camera.quaternion.clone().invert();
		const screenAxes = axes.map((axis) => {
			const projected = axis.clone().applyQuaternion(inverseView);
			return new Vector2(projected.x, projected.y);
		});
		// Dampen the inverse projection so that nearly edge-on constraints stay stable.
		const damping = 0.025;
		const first = screenAxes[0]!;
		const a = first.lengthSq() + damping;
		const x = motion.dot(first);
		const second = screenAxes[1];
		if (!second) return axes[0]!.clone().multiplyScalar(x / a);
		const b = first.dot(second);
		const c = second.lengthSq() + damping;
		const y = motion.dot(second);
		const determinant = a * c - b * b;
		return axes[0]!.clone().multiplyScalar((c * x - b * y) / determinant)
			.addScaledVector(axes[1]!, (a * y - b * x) / determinant);
	}

	private RadiusInternal(mark: FViewportMark): number {
		const depth = -Position(mark).applyMatrix4(this._camera.matrixWorldInverse).z;
		return 81 * 2 * Math.tan(Math.PI / 6) * depth / Math.max(1, this._canvas.clientHeight);
	}

	private HandleInternal(mark: FViewportMark, axis: Vector3): Vector2[] {
		const origin = Position(mark);
		const radius = this.RadiusInternal(mark);
		const points: Vector3[] = [origin, origin.clone().addScaledVector(axis, radius)];
		if (this._mode === "rotate") {
			const side = axis.clone().cross(Math.abs(axis.y) < 0.9 ? Directions[2]! : Directions[0]!).normalize();
			const up = axis.clone().cross(side);
			points.length = 0;
			for (let i = 0; i <= 48; i++) {
				const angle = 2 * Math.PI * i / 48;
				points.push(origin.clone().addScaledVector(side, Math.cos(angle) * radius * 0.8).addScaledVector(up, Math.sin(angle) * radius * 0.8));
			}
		}
		const projected = points.map((point) => this.ProjectInternal(point));
		return projected.every((point) => point !== undefined) ? projected as Vector2[] : [];
	}

	private ProjectInternal(position: Vector3): Vector2 | undefined {
		const point = position.clone().project(this._camera);
		const rect = this._canvas.getBoundingClientRect();
		if (point.z < -1 || point.z > 1 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
		return new Vector2((1 + point.x) * rect.width / 2, (1 - point.y) * rect.height / 2);
	}

	private PointInternal(event: MouseEvent): Vector2 {
		const rect = this._canvas.getBoundingClientRect();
		return new Vector2(event.clientX - rect.left, event.clientY - rect.top);
	}

	private DrawInternal(edit?: FPreviewEdit): void {
		const overlay = this._controls.Overlay;
		const index = this._marks.findIndex((item) => item.Name === this._selected);
		const mark = this._marks[index];
		if (!mark) { overlay.replaceChildren(); return; }
		const current = { ...mark };
		if (edit?.Position) [current.X, current.Y, current.Z] = edit.Position;
		if (edit?.Rotation) current.Rotation = edit.Rotation;
		if (edit?.Size) current.Size = edit.Size;
		const ns = "http://www.w3.org/2000/svg";
		const nodes: SVGElement[] = [];
		const outline = document.createElementNS(ns, "polygon");
		const bounds = this.BoundsInternal(current, index);
		if (bounds.length > 2) {
			outline.setAttribute("data-preview-selection", "");
			outline.setAttribute("points", bounds.map(({ x, y }) => `${x},${y}`).join(" "));
			outline.setAttribute("fill", "none");
			outline.setAttribute("stroke", "#ff9f38");
			outline.setAttribute("stroke-width", "2");
			nodes.push(outline);
		}
		if (!this.EligibleInternal(mark)) { overlay.replaceChildren(...nodes); return; }
		for (const [index, direction] of this.AxesInternal(current).entries()) {
			const path = this.HandleInternal(current, direction);
			const tip = path.at(-1);
			if (!tip) continue;
			const color = this._drag?.axis === index ? "#ffe17b" : Colors[index]!;
			const line = document.createElementNS(ns, "polyline");
			line.setAttribute("data-axis", "xyz"[index]!);
			line.setAttribute("points", path.map(({ x, y }) => `${x},${y}`).join(" "));
			line.setAttribute("fill", "none");
			line.setAttribute("stroke", color);
			line.setAttribute("stroke-width", "3");
			nodes.push(line);
			if (this._mode === "rotate") continue;
			const cap = document.createElementNS(ns, this._mode === "scale" ? "rect" : "polygon");
			if (this._mode === "scale") {
				cap.setAttribute("x", String(tip.x - 5));
				cap.setAttribute("y", String(tip.y - 5));
				cap.setAttribute("width", "10");
				cap.setAttribute("height", "10");
			} else {
				const axis = tip.clone().sub(path[0]!).normalize();
				const base = tip.clone().addScaledVector(axis, -14);
				const side = new Vector2(-axis.y, axis.x).multiplyScalar(5);
				cap.setAttribute("points", [tip, base.clone().add(side), base.sub(side)].map(({ x, y }) => `${x},${y}`).join(" "));
			}
			cap.setAttribute("fill", color);
			nodes.push(cap);
		}
		overlay.replaceChildren(...nodes);
	}

	private BoundsInternal(mark: FViewportMark, index: number): Vector2[] {
		const origin = Position(mark);
		const size = mark.ModelBounds?.Size ?? mark.Size ?? (index % 2 === 0 ? [1, 1, 1] : undefined);
		const points: Vector3[] = [];
		if (size) {
			const rotation = Orientation(mark);
			for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
				points.push(new Vector3(x * size[0]!, y * size[1]!, z * size[2]!).add(new Vector3(...(mark.ModelBounds?.Center ?? [0, 0, 0]))).applyQuaternion(rotation).add(origin));
			}
		} else {
			for (let step = 0; step < 24; step++) {
				const angle = step * Math.PI / 12;
				points.push(new Vector3(Math.cos(angle) * 0.5, Math.sin(angle) * 0.5, 0).applyQuaternion(this._camera.quaternion).add(origin));
			}
		}
		const projected = points.map((point) => this.ProjectInternal(point));
		return projected.every((point) => point !== undefined) ? Hull(projected as Vector2[]) : [];
	}
}

/** @deprecated Use CSPreviewGizmo. */
export { CSPreviewGizmo as PreviewGizmo };

/** @deprecated Use FPreviewGizmoMode. */
export type { FPreviewGizmoMode as GizmoMode };

/** @deprecated Use FPreviewEdit. */
export type { FPreviewEdit as PreviewEdit };

/** @deprecated Use IPreviewControls. */
export type { IPreviewControls as PreviewControls };
