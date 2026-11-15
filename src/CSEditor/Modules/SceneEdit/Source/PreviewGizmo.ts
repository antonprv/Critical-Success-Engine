// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Box3, PerspectiveCamera, Quaternion, Ray, Raycaster, Sphere, Vector2, Vector3 } from "three/webgpu";
import type { CsPose } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";
import type { ViewportMark } from "./EditorViewport";

type Triple = [number, number, number];
type Rotation = [number, number, number, number];
export type GizmoMode = "move" | "rotate" | "scale";
export interface PreviewEdit { Name: string; Position?: Triple; Rotation?: Rotation; Size?: Triple; }
export interface PreviewControls {
	Overlay: SVGSVGElement;
	Select(name: string): void;
	Commit(edit: PreviewEdit): void;
}

const Colors = ["#f05e63", "#76dc62", "#519dff"];
const Directions = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const Position = (mark: ViewportMark): Vector3 => new Vector3(mark.X, mark.Y, mark.Z);
const Orientation = (mark: ViewportMark): Quaternion => new Quaternion(...(mark.Rotation ?? [0, 0, 0, 1]));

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
export class PreviewGizmo {
	private readonly _camera = new PerspectiveCamera(60, 1, 0.05, 500);
	private readonly _caster = new Raycaster();
	private _marks: readonly ViewportMark[] = [];
	private _selected = "";
	private _mode: GizmoMode = "move";
	private _local = false;
	private _snap = false;
	private _drag: { mark: ViewportMark; axis: number; direction: Vector3; start: Vector2; tangent: Vector2; gain: number; edit?: PreviewEdit } | undefined;

	public constructor(private readonly _canvas: HTMLCanvasElement, private readonly _controls: PreviewControls, private readonly _preview: (edit?: PreviewEdit) => void) {}

	public Camera(pose: CsPose): void {
		this._camera.position.set(pose[0], pose[1], pose[2]);
		this._camera.quaternion.set(pose[3], pose[4], pose[5], pose[6]);
		this._camera.aspect = this._canvas.clientWidth / Math.max(1, this._canvas.clientHeight);
		this._camera.updateProjectionMatrix();
		this._camera.updateMatrixWorld();
		this.Draw();
	}

	public Sync(marks: readonly ViewportMark[]): void {
		this._marks = marks;
		this.Cancel();
	}

	public Configure(name: string, mode: GizmoMode, local: boolean, snap = false): void {
		if (name === this._selected && mode === this._mode && local === this._local && snap === this._snap) return;
		this._selected = name;
		this._mode = mode;
		this._local = local;
		this._snap = snap;
		this.Cancel();
	}

	public Pick(event: MouseEvent): string {
		const point = this.Point(event);
		const rect = this._canvas.getBoundingClientRect();
		this._caster.setFromCamera(new Vector2(2 * point.x / rect.width - 1, 1 - 2 * point.y / rect.height), this._camera);
		const ray = this._caster.ray;
		let distance = Infinity;
		let picked = "";
		for (const [index, mark] of this._marks.entries()) {
			const inverse = Orientation(mark).invert();
			const local = new Ray(ray.origin.clone().sub(Position(mark)).applyQuaternion(inverse), ray.direction.clone().applyQuaternion(inverse));
			const hit = new Vector3();
			const size = mark.Size ?? (index % 2 === 0 ? [1, 1, 1] : undefined);
			const half = size ? new Vector3(...size).multiplyScalar(0.5) : undefined;
			const intersection = half
				? local.intersectBox(new Box3(half.clone().negate(), half), hit)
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
		if (!mark || !this.Eligible(mark)) return false;
		const point = this.Point(event);
		const center = this.Project(Position(mark));
		if (!center) return false;
		let nearest = 9;
		for (const [axis, direction] of this.Axes(mark).entries()) {
			const path = this.Handle(mark, direction);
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
				const gain = this._mode === "rotate" ? 1 / Math.max(24, center.distanceTo(point)) : this.Radius(mark) / length;
				this._drag = { mark, axis, direction, start: point, tangent, gain };
			}
		}
		return this._drag !== undefined;
	}

	public Drag(event: PointerEvent): void {
		const drag = this._drag;
		if (!drag) return;
		const delta = this.Point(event).sub(drag.start).dot(drag.tangent) * drag.gain;
		const step = this._mode === "move" ? 1 : this._mode === "rotate" ? Math.PI / 12 : drag.mark.Size![drag.axis]! * 0.25;
		const movement = this._mode === "scale" ? 2 * delta : delta;
		const amount = this._snap && step > 0 ? Math.sign(movement) * Math.round(Math.abs(movement) / step) * step : movement;
		if (amount === 0) {
			if (drag.edit) {
				delete drag.edit;
				this._preview();
				this.Draw();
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
			const size: Triple = [...drag.mark.Size!];
			const original = size[drag.axis]!;
			size[drag.axis] = Number(Math.max(Math.min(0.1, original), original + amount).toFixed(6));
			drag.edit = { Name: drag.mark.Name, Size: size };
		}
		this._preview(drag.edit);
		this.Draw(drag.edit);
	}

	public End(): void {
		const edit = this._drag?.edit;
		this.Cancel();
		if (edit) this._controls.Commit(edit);
	}

	public Cancel(): void {
		const editing = this._drag?.edit !== undefined;
		this._drag = undefined;
		if (editing) this._preview();
		this.Draw();
	}

	private Eligible(mark: ViewportMark): boolean {
		if (this._mode === "scale") return mark.Size !== undefined;
		if (this._mode === "rotate") return mark.CanRotate !== false;
		return true;
	}

	private Axes(mark: ViewportMark): Vector3[] {
		return Directions.map((direction) => this._local || this._mode === "scale"
			? direction.clone().applyQuaternion(Orientation(mark)) : direction.clone());
	}

	private Radius(mark: ViewportMark): number {
		const depth = -Position(mark).applyMatrix4(this._camera.matrixWorldInverse).z;
		return 81 * 2 * Math.tan(Math.PI / 6) * depth / Math.max(1, this._canvas.clientHeight);
	}

	private Handle(mark: ViewportMark, axis: Vector3): Vector2[] {
		const origin = Position(mark);
		const radius = this.Radius(mark);
		const points: Vector3[] = [origin, origin.clone().addScaledVector(axis, radius)];
		if (this._mode === "rotate") {
			const side = axis.clone().cross(Math.abs(axis.y) < 0.9 ? Directions[1]! : Directions[0]!).normalize();
			const up = axis.clone().cross(side);
			points.length = 0;
			for (let i = 0; i <= 48; i++) {
				const angle = 2 * Math.PI * i / 48;
				points.push(origin.clone().addScaledVector(side, Math.cos(angle) * radius * 0.8).addScaledVector(up, Math.sin(angle) * radius * 0.8));
			}
		}
		const projected = points.map((point) => this.Project(point));
		return projected.every((point) => point !== undefined) ? projected as Vector2[] : [];
	}

	private Project(position: Vector3): Vector2 | undefined {
		const point = position.clone().project(this._camera);
		const rect = this._canvas.getBoundingClientRect();
		if (point.z < -1 || point.z > 1 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
		return new Vector2((1 + point.x) * rect.width / 2, (1 - point.y) * rect.height / 2);
	}

	private Point(event: MouseEvent): Vector2 {
		const rect = this._canvas.getBoundingClientRect();
		return new Vector2(event.clientX - rect.left, event.clientY - rect.top);
	}

	private Draw(edit?: PreviewEdit): void {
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
		const bounds = this.Bounds(current, index);
		if (bounds.length > 2) {
			outline.setAttribute("data-preview-selection", "");
			outline.setAttribute("points", bounds.map(({ x, y }) => `${x},${y}`).join(" "));
			outline.setAttribute("fill", "none");
			outline.setAttribute("stroke", "#ff9f38");
			outline.setAttribute("stroke-width", "2");
			nodes.push(outline);
		}
		if (!this.Eligible(mark)) { overlay.replaceChildren(...nodes); return; }
		for (const [index, direction] of this.Axes(current).entries()) {
			const path = this.Handle(current, direction);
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

	private Bounds(mark: ViewportMark, index: number): Vector2[] {
		const origin = Position(mark);
		const size = mark.Size ?? (index % 2 === 0 ? [1, 1, 1] : undefined);
		const points: Vector3[] = [];
		if (size) {
			const rotation = Orientation(mark);
			for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
				points.push(new Vector3(x * size[0]!, y * size[1]!, z * size[2]!).applyQuaternion(rotation).add(origin));
			}
		} else {
			for (let step = 0; step < 24; step++) {
				const angle = step * Math.PI / 12;
				points.push(new Vector3(Math.cos(angle) * 0.5, Math.sin(angle) * 0.5, 0).applyQuaternion(this._camera.quaternion).add(origin));
			}
		}
		const projected = points.map((point) => this.Project(point));
		return projected.every((point) => point !== undefined) ? Hull(projected as Vector2[]) : [];
	}
}
