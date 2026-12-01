// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSFlyCursorCapture } from "./FlyCursorCapture";
import type { CsPose, CsShape } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";
import type { CsModel } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsModels";
import { DisposeEditorModel, EditorModelUrl } from "./EditorModel";
import { CSViewportModelLoads } from "./ViewportModelLoads";
import type { FPreviewGizmoMode, IPreviewControls, FPreviewEdit } from "./PreviewGizmo";
import type { FPreviewSnapOptions } from "./PreviewSnapOptions";
import { FQuat } from "../../../../CSEngine/Core/Source/Engine/Math/Quat";
import { FVec3 } from "../../../../CSEngine/Core/Source/Engine/Math/Vec3";
import { RoundShapeScale, ScaledCapsuleHeight } from "../../../../CSEngine/Core/Source/Engine/Core/Shapes";

/** One entity the editor session already has a position for. */
export interface FViewportMark {
	Name: string;
	Parent?: string;
	X: number;
	Y: number;
	Z: number;
	/** Present only when the session recorded a box extent. */
	Size?: [number, number, number];
	Shape?: FViewportShape;
	Triangles?: number[];
	Color?: [number, number, number];
	/** Literal glTF reference from the entity's mesh component, if present. */
	Model?: { RootUrl: string; Filename: string; };
	/** Local bounds used for model selection; independent of editable box dimensions. */
	ModelBounds?: { Center: [number, number, number]; Size: [number, number, number]; };
	Rotation?: [number, number, number, number];
	CanRotate?: boolean;
	/** Collision volume drawn as a light burgundy wireframe when requested. */
	Collision?: FViewportShape;
	/** Per-axis scale in viewport axes. Present for authored map entities. */
	Scale?: [number, number, number];
}

export interface IViewportRenderer {
	Resize(width: number, height: number, ratio: number): void;
	Render(scene: IViewportScene): void;
	Dispose(): void;
	LoadModel?(url: string): Promise<CsModel>;
	ModelBounds?(model: CsModel): { Center: [number, number, number]; Size: [number, number, number]; } | null;
}

export interface IViewportScene {
	PoseCamera(pose: CsPose, fov: number): void;
	SetAspect(aspect: number): void;
	Spawn(id: number, shape: FViewportShape, pose: CsPose, color: [number, number, number], shading?: "Lambert" | "Basic", surface?: { DoubleSided?: boolean; Wireframe?: boolean }): void;
	SetPose(id: number, pose: CsPose): void;
	Remove(id: number): void;
	Clear(): void;
	SpawnModel?(id: number, model: CsModel, pose: CsPose, scale?: [number, number, number]): void;
	SetModelScale?(id: number, scale: [number, number, number]): void;
	Animate?(id: number, clip: string, time: number, loop?: boolean): void;
	LocalBounds?(id: number): { Center: [number, number, number]; Size: [number, number, number]; } | null;
	EditorBackground?(colors?: readonly [string, string, string]): void;
	UpdateGrid?(rig: CsPose): void;
	DisposeGrid?(): void;
}

export type FViewportShape = Exclude<CsShape, { Kind: "Geometry" }>;

/** Multiplies a viewport shape by a per-axis scale. Identity returns the same shape. */
export function ScaledViewportShape(shape: FViewportShape, scale: readonly [number, number, number]): FViewportShape {
	if (scale[0] === 1 && scale[1] === 1 && scale[2] === 1) return shape;
	if (shape.Kind === "Box") {
		return { Kind: "Box", Size: [shape.Size[0] * scale[0], shape.Size[1] * scale[1], shape.Size[2] * scale[2]] };
	}
	if (shape.Kind === "Sphere") {
		const uniform = RoundShapeScale(scale).Sphere;
		return { Kind: "Sphere", Diameter: shape.Diameter * uniform };
	}
	if (shape.Kind === "Capsule") {
		const radius = shape.Radius * RoundShapeScale(scale).Radius;
		return { Kind: "Capsule", Radius: radius, Height: ScaledCapsuleHeight(shape.Height * scale[2], radius) };
	}
	if (shape.Kind === "Cylinder") {
		return { Kind: "Cylinder", Diameter: shape.Diameter * RoundShapeScale(scale).Radius, Height: shape.Height * scale[2] };
	}
	const vertices = shape.Vertices.map((value, index) => value * scale[index % 3]!);
	return { ...shape, Vertices: vertices };
}

export interface IViewportDependencies {
	Create(canvas: HTMLCanvasElement): Promise<IViewportRenderer>;
	Scene(): IViewportScene | Promise<IViewportScene>;
}

export interface FViewportCancellation {
	cancelled: boolean;
}

export interface IEditorViewport {
	Sync(marks: readonly FViewportMark[]): void;
	/** Loaded clip names for an entity; empty while its model is unavailable. */
	AnimationClips?(name: string): readonly string[];
	/** Duration in seconds for a loaded clip, or null if it is unavailable. */
	AnimationDuration?(name: string, clip: string): number | null;
	/** Preview a loaded clip at a time in seconds. */
	PoseAnimation?(name: string, clip: string, time: number): boolean;
	Configure?(name: string, mode: FPreviewGizmoMode, local: boolean, snap?: boolean, options?: FPreviewSnapOptions): void;
	Background?(colors?: readonly [string, string, string]): void;
	Frame?(selectionOnly: boolean): void;
	Pick?(event: MouseEvent): string;
	CapturePreview?(): string;
	/** Yaw and pitch, in radians, around the session center. */
	Orbit(yaw: number, pitch: number): void;
	/** Moves the look target along the camera's right and up axes. */
	Pan(right: number, up: number): void;
	/** Multiplies the distance to the look target. */
	Zoom(factor: number): void;
	Stop(): void;
}

const IdleView: IEditorViewport = {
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

interface FViewportCameraRig {
	targetX: number;
	targetY: number;
	targetZ: number;
	yaw: number;
	pitch: number;
	distance: number;
}

/** A camera looking at the entities, written through PoseCamera. */
export function CameraPose(marks: readonly FViewportMark[]): CsPose {
	return PoseOf(Frame(marks));
}

function Frame(marks: readonly FViewportMark[]): FViewportCameraRig {
	const center = Centroid(marks);
	let radius = 2;
	for (const mark of marks) {
		radius = Math.max(radius, Math.hypot(mark.X - center.x, mark.Y - center.y, mark.Z - center.z) + (mark.Size ? Math.hypot(...mark.Size) / 2 : 1.5));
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

function Centroid(marks: readonly FViewportMark[]): { x: number; y: number; z: number; } {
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

function PoseOf(rig: FViewportCameraRig): CsPose {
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
 * A cancel flag set during renderer or scene creation discards the late view.
 */
export async function MountEditorViewport(
	canvas: HTMLCanvasElement,
	marks: readonly FViewportMark[],
	deps?: IViewportDependencies,
	cancel?: FViewportCancellation,
	hooks?: {
		observe?: (canvas: HTMLCanvasElement, onResize: () => void) => { disconnect(): void; };
		frame?: (draw: () => void) => number;
		cancelFrame?: (id: number) => void;
		ratio?: () => number;
	},
	controls?: IPreviewControls,
): Promise<IEditorViewport> {
	const Gizmo = controls ? (await import("./PreviewGizmo")).CSPreviewGizmo : undefined;
	const create = deps?.Create ?? (async (node: HTMLCanvasElement): Promise<IViewportRenderer> => {
		const { CsRenderer } = await import("../../../../CSEngine/Modules/Engine/CSRender/Source/CsRenderer");
		const { CsScene } = await import("../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene");
		const { Box3, Vector3 } = await import("three/webgpu");
		const renderer = await CsRenderer.Create(node);
		return {
			ModelBounds(model: CsModel) {
				model.Root.updateMatrixWorld(true);
				const box = new Box3().setFromObject(model.Root);
				if (box.isEmpty()) return null;
				const center = box.getCenter(new Vector3()), size = box.getSize(new Vector3());
				if (![center.x, center.y, center.z, size.x, size.y, size.z].every(Number.isFinite)) return null;
				return { Center: [center.x, center.y, center.z], Size: [size.x, size.y, size.z] };
			},
			async LoadModel(url: string): Promise<CsModel> {
				const { CsModels } = await import("../../../../CSEngine/Modules/Engine/CSRender/Source/CsModels");
				const loader = await CsModels.Create(renderer);
				try { return await loader.Load(url); } finally { loader.Dispose(); }
			},
			Resize(width: number, height: number, ratio: number): void {
				renderer.Resize(width, height, ratio);
			},
			Render(next: IViewportScene): void {
				renderer.Render(next as InstanceType<typeof CsScene>);
			},
			Dispose(): void {
				renderer.Dispose();
			},
		};
	});
	const make = deps?.Scene ?? (async (): Promise<IViewportScene> => {
		const { CsScene } = await import("../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene");
		const scene = new CsScene();
		if (!controls) return scene;
		scene.Camera.far = 15000;
		scene.Camera.updateProjectionMatrix();
		const { CSPreviewEnvironment } = await import("./PreviewEnvironment.ts");
		const environment = new CSPreviewEnvironment(scene.Scene);
		return Object.assign(scene, {
			EditorBackground: (colors?: readonly [string, string, string]) => environment.Configure(colors),
			UpdateGrid: (pose: CsPose) => environment.Update(pose),
			DisposeGrid: () => environment.Dispose(),
		});
	});
	const renderer = await create(canvas);
	if (cancel?.cancelled) {
		renderer.Dispose();
		return IdleView;
	}
	let scene: IViewportScene;
	try {
		scene = await make();
	} catch (error) {
		renderer.Dispose();
		throw error;
	}
	if (cancel?.cancelled) {
		scene.DisposeGrid?.();
		scene.Clear();
		renderer.Dispose();
		return IdleView;
	}
	const ids = new Map<string, number>();
	const collisionIds = new Map<string, number>();
	const collisionKeys = new Map<string, string>();
	const CollisionColor: [number, number, number] = [0.76, 0.36, 0.42];
	const sizes = new Map<string, string>();
	const modelBounds = new Map<number, { Center: [number, number, number]; Size: [number, number, number]; }>();
	const modelClips = new Map<number, readonly { name: string; duration: number; }[]>();
	let currentMarks = marks;
	let nextId = 1;
	let handle = 0;
	let stopped = false;
	const modelLoads = new CSViewportModelLoads<CsModel, CsPose>(
		(url) => renderer.LoadModel ? renderer.LoadModel(url) : Promise.reject(new Error("Model loading is unavailable.")),
		(id, model, modelPose) => {
			const mark = currentMarks.find(({ Name }) => ids.get(Name) === id);
			scene.SpawnModel?.(id, model, modelPose, mark?.Scale);
			modelClips.set(id, model.Animations.map(({ name, duration }) => ({ name, duration })));
			const bounds = renderer.ModelBounds?.(model);
			if (bounds) modelBounds.set(id, bounds);
			gizmo?.Sync(interactionMarks(currentMarks));
			controls?.AnimationsChanged?.();
			if (!held) { rig = Frame(framingMarks(currentMarks)); apply(); }
		},
		(id) => { modelBounds.delete(id); modelClips.delete(id); scene.Remove(id); controls?.AnimationsChanged?.(); }, DisposeEditorModel,
		() => controls?.Feedback?.("The model could not be loaded."),
	);
	let held = false;
	let selected = "";
	let rig = Frame(marks);
	let fov = Math.PI / 3;
	const scaledBounds = (mark: FViewportMark) => {
		const id = ids.get(mark.Name);
		const bounds = id === undefined ? undefined : modelBounds.get(id);
		const scale = mark.Scale;
		if (!bounds || !scale) return bounds;
		const scaled = ([x, y, z]: [number, number, number]): [number, number, number] =>
			[x * scale[0], y * scale[1], z * scale[2]];
		return { Center: scaled(bounds.Center), Size: scaled(bounds.Size) };
	};
	const interactionMarks = (current: readonly FViewportMark[]): FViewportMark[] => current.map((mark) => {
		const bounds = scaledBounds(mark);
		return bounds ? { ...mark, ModelBounds: bounds } : mark;
	});
	const framingMarks = (current: readonly FViewportMark[]): FViewportMark[] => current.map((mark) => {
		const bounds = scaledBounds(mark) ?? mark.ModelBounds;
		if (!bounds) return mark;
		const center = FQuat.FromTuple(mark.Rotation ?? [0, 0, 0, 1]).Rotate(FVec3.FromTuple(bounds.Center));
		return { ...mark, X: mark.X + center.X, Y: mark.Y + center.Y, Z: mark.Z + center.Z, Size: bounds.Size };
	});
	const aim = (current: readonly FViewportMark[]): void => {
		if (!held) rig = Frame(framingMarks(current));
		else {
			const center = Centroid(current);
			rig = { ...rig, targetX: center.x, targetY: center.y, targetZ: center.z };
		}
		scene.PoseCamera(PoseOf(rig), fov);
	};
	const pose = (mark: FViewportMark): CsPose => [mark.X, mark.Y, mark.Z, ...(mark.Rotation ?? [0, 0, 0, 1] as const)];
	const colorOf = (mark: FViewportMark, index: number): [number, number, number] =>
		mark.Color ?? Colors[index % Colors.length]!;
	function showEdit(edit?: FPreviewEdit): void {
		const edited = edit && currentMarks.find((mark) => mark.Name === edit.Name);
		const moved = new Set<string>();
		if (edited && (edit.Position || edit.Rotation)) {
			moved.add(edited.Name);
			for (let before = 0; before !== moved.size;) {
				before = moved.size;
				for (const mark of currentMarks) if (mark.Parent && moved.has(mark.Parent)) moved.add(mark.Name);
			}
		}
		const pivot = edited ? new FVec3(edited.X, edited.Y, edited.Z) : new FVec3();
		const target = edit?.Position ? FVec3.FromTuple(edit.Position) : pivot;
		const turn = edit?.Rotation
			? FQuat.FromTuple(edit.Rotation).Mul(FQuat.FromTuple(edited?.Rotation ?? [0, 0, 0, 1]).Inverse())
			: FQuat.Identity();
		for (const [index, mark] of currentMarks.entries()) {
			const id = ids.get(mark.Name);
			if (id === undefined) continue;
			const next = edit?.Name === mark.Name ? edit : undefined;
			const size = next?.Size ?? mark.Size;
			const factor = next?.Scale && mark.Scale
				? next.Scale.map((value, axis) => value / mark.Scale![axis]!) as [number, number, number]
				: undefined;
			const scaledShape = factor && mark.Shape ? ScaledViewportShape(mark.Shape, factor) : undefined;
			const original = pose(mark);
			const changed = moved.has(mark.Name);
			const position = changed ? turn.Rotate(new FVec3(mark.X, mark.Y, mark.Z).Sub(pivot)).Add(target).ToTuple() : original.slice(0, 3);
			const rotation = changed ? turn.Mul(FQuat.FromTuple(mark.Rotation ?? [0, 0, 0, 1])).Normalized().ToTuple() : original.slice(3);
			const nextPose: CsPose = [position[0]!, position[1]!, position[2]!, rotation[0]!, rotation[1]!, rotation[2]!, rotation[3]!];
			const scaledKey = scaledShape ? JSON.stringify(scaledShape) : undefined;
			if (scaledShape && scaledKey && sizes.get(mark.Name) !== scaledKey) {
				scene.Spawn(id, scaledShape, nextPose, colorOf(mark, index));
				sizes.set(mark.Name, scaledKey);
			} else if (size && sizes.get(mark.Name) !== size.join(",")) {
				scene.Spawn(id, { Kind: "Box", Size: size }, nextPose, colorOf(mark, index));
				sizes.set(mark.Name, size.join(","));
			} else scene.SetPose(id, nextPose);
			if (mark.Model && modelClips.has(id)) scene.SetModelScale?.(id, next?.Scale ?? mark.Scale ?? [1, 1, 1]);
			const collisionId = collisionIds.get(mark.Name);
			if (collisionId !== undefined && factor && mark.Collision) {
				scene.Spawn(collisionId, ScaledViewportShape(mark.Collision, factor), nextPose, CollisionColor, "Basic", { Wireframe: true, DoubleSided: true });
			} else if (collisionId !== undefined) scene.SetPose(collisionId, nextPose);
		}
	}
	const gizmo = controls && Gizmo ? new Gizmo(canvas, controls, showEdit) : undefined;
	const place = (current: readonly FViewportMark[]): void => {
		if (!gizmo || ids.size === 0 || current.length !== ids.size || current.some((mark) => !ids.has(mark.Name))) aim(current);
		currentMarks = current;
		const seen = new Set<string>();
		for (const [index, mark] of current.entries()) {
			seen.add(mark.Name);
			let id = ids.get(mark.Name);
			const modelUrl = mark.Model ? EditorModelUrl(mark.Model.RootUrl, mark.Model.Filename) : null;
			const shapeKey = modelUrl ? `model:${modelUrl}` : JSON.stringify({
				shape: mark.Shape, triangles: mark.Triangles, size: mark.Size,
				color: mark.Color, fallback: index % 2,
			});
			if (id === undefined || sizes.get(mark.Name) !== shapeKey) {
				id ??= nextId++;
				modelLoads.Remove(id);
				modelBounds.delete(id);
				modelClips.delete(id);
				ids.set(mark.Name, id);
				sizes.set(mark.Name, shapeKey);
				const color = colorOf(mark, index);
				const shape = mark.Shape ?? (mark.Triangles
					? { Kind: "Triangles" as const, Vertices: mark.Triangles }
					: mark.Size
					? { Kind: "Box" as const, Size: mark.Size }
					: index % 2 === 0
						? { Kind: "Box" as const, Size: [1, 1, 1] as [number, number, number] }
						: { Kind: "Sphere" as const, Diameter: 1 });
				if (shape.Kind === "Triangles") scene.Spawn(id, shape, pose(mark), color, "Lambert", { DoubleSided: true });
				else scene.Spawn(id, shape, pose(mark), color);
			} else {
				scene.SetPose(id, pose(mark));
			}
			if (modelUrl && renderer.LoadModel && scene.SpawnModel) {
				modelLoads.Update(id, modelUrl, pose(mark));
				if (modelClips.has(id)) scene.SetModelScale?.(id, mark.Scale ?? [1, 1, 1]);
			}
			const collisionKey = mark.Collision ? JSON.stringify(mark.Collision) : "";
			const collisionId = collisionIds.get(mark.Name);
			if (mark.Collision && collisionKeys.get(mark.Name) !== collisionKey) {
				const overlay = collisionId ?? nextId++;
				collisionIds.set(mark.Name, overlay);
				collisionKeys.set(mark.Name, collisionKey);
				scene.Spawn(overlay, mark.Collision, pose(mark), CollisionColor, "Basic", { Wireframe: true, DoubleSided: true });
			} else if (mark.Collision && collisionId !== undefined) scene.SetPose(collisionId, pose(mark));
			else if (!mark.Collision && collisionId !== undefined) {
				scene.Remove(collisionId);
				collisionIds.delete(mark.Name);
				collisionKeys.delete(mark.Name);
			}
		}
		for (const [name, id] of [...ids]) {
			if (!seen.has(name)) {
				modelLoads.Remove(id);
				ids.delete(name);
				sizes.delete(name);
				scene.Remove(id);
				const overlay = collisionIds.get(name);
				if (overlay !== undefined) {
					scene.Remove(overlay);
					collisionIds.delete(name);
					collisionKeys.delete(name);
				}
			}
		}
		gizmo?.Sync(interactionMarks(current));
		gizmo?.Camera(PoseOf(rig), fov);
	};
	const resize = (): void => {
		if (stopped) return;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width < 1 || height < 1) return;
		const ratio = hooks?.ratio?.() ?? (typeof devicePixelRatio === "number" ? devicePixelRatio : 1);
		renderer.Resize(width, height, ratio);
		scene.SetAspect(width / height);
		gizmo?.Camera(PoseOf(rig), fov);
	};
	const draw = (): void => {
		if (stopped) return;
		if (canvas.clientWidth >= 1 && canvas.clientHeight >= 1) renderer.Render(scene);
		handle = (hooks?.frame ?? requestAnimationFrame)(draw);
	};
	const apply = (): void => {
		const pose = PoseOf(rig);
		if (!stopped) scene.PoseCamera(pose, fov);
		scene.UpdateGrid?.(pose);
		gizmo?.Camera(pose, fov);
	};
	const unlisten = listen(canvas, {
		Orbit(yaw: number, pitch: number): void {
			held = true;
			rig = { ...rig, yaw: rig.yaw + yaw, pitch: Math.min(1.2, Math.max(-1.2, rig.pitch + pitch)) };
			apply();
		},
		Pan(right: number, up: number): void {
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
		Zoom(factor: number): void {
			held = true;
			rig = { ...rig, distance: Math.min(10000, Math.max(0.5, rig.distance * factor)) };
			apply();
		},
		Fly(forward: number, right: number, up: number, localUp = 0): void {
			held = true;
			const rotation = FQuat.FromTuple(PoseOf(rig).slice(3) as [number, number, number, number]);
			const motion = rotation.Rotate(new FVec3(right, localUp, -forward));
			rig = { ...rig, targetX: rig.targetX + motion.X, targetY: rig.targetY + motion.Y + up, targetZ: rig.targetZ + motion.Z };
			apply();
		},
		Look(yaw: number, pitch: number): void {
			held = true;
			const eye = PoseOf(rig);
			rig = { ...rig, yaw: rig.yaw + yaw, pitch: Math.min(1.55, Math.max(-1.55, rig.pitch + pitch)) };
			const offset = PoseOf(rig);
			rig = { ...rig, targetX: rig.targetX + eye[0] - offset[0], targetY: rig.targetY + eye[1] - offset[1], targetZ: rig.targetZ + eye[2] - offset[2] };
			apply();
		},
		Fov(delta: number): void { fov = Math.max(0.25, Math.min(2.4, fov + delta)); apply(); },
	}, gizmo);
	place(marks);
	const observer = (hooks?.observe ?? observeElement)(canvas, resize);
	resize();
	handle = (hooks?.frame ?? requestAnimationFrame)(draw);
	return {
		Sync(next: readonly FViewportMark[]): void {
			if (!stopped) place(next);
		},
		AnimationClips(name): readonly string[] {
			const id = ids.get(name);
			return stopped || id === undefined ? [] : (modelClips.get(id) ?? []).map((clip) => clip.name);
		},
		AnimationDuration(name, clip): number | null {
			const id = ids.get(name);
			return stopped || id === undefined ? null : modelClips.get(id)?.find((item) => item.name === clip)?.duration ?? null;
		},
		PoseAnimation(name, clip, time): boolean {
			const id = ids.get(name);
			if (stopped || id === undefined || !scene.Animate || !Number.isFinite(time) || time < 0 || !modelClips.get(id)?.some((item) => item.name === clip)) return false;
			scene.Animate(id, clip, time, false);
			const bounds = scene.LocalBounds?.(id);
			if (bounds) { modelBounds.set(id, bounds); gizmo?.Sync(interactionMarks(currentMarks)); }
			return true;
		},
		Configure(name, mode, local, snap, options): void {
			if (stopped) return;
			selected = name;
			gizmo?.Configure(name, mode, local, snap, options);
		},
		Background(colors): void { scene.EditorBackground?.(colors); scene.UpdateGrid?.(PoseOf(rig)); },
		CapturePreview(): string {
			if (stopped || canvas.clientWidth < 1 || canvas.clientHeight < 1) return "";
			renderer.Render(scene);
			return canvas.toDataURL("image/png");
		},
		Pick(event): string { return stopped ? "" : gizmo?.Pick(event) ?? ""; },
		Frame(selectionOnly): void {
			if (stopped) return;
			const targets = framingMarks(selectionOnly ? currentMarks.filter((mark) => mark.Name === selected) : currentMarks);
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
			if (!stopped) unlisten.Orbit(yaw, pitch);
		},
		Pan(right: number, up: number): void {
			if (!stopped) unlisten.Pan(right, up);
		},
		Zoom(factor: number): void {
			if (!stopped) unlisten.Zoom(factor);
		},
		Stop(): void {
			if (stopped) return;
			stopped = true;
			modelLoads.Dispose();
			(hooks?.cancelFrame ?? cancelAnimationFrame)(handle);
			observer.disconnect();
			unlisten.Disconnect();
			controls?.Overlay.replaceChildren();
			scene.DisposeGrid?.();
			scene.Clear();
			renderer.Dispose();
		},
	};
}

function listen(
	canvas: HTMLCanvasElement,
	change: {
		Orbit(yaw: number, pitch: number): void; Pan(right: number, up: number): void; Zoom(factor: number): void;
		Fly(forward: number, right: number, up: number, localUp?: number): void;
		Look(yaw: number, pitch: number): void; Fov(delta: number): void;
	},
	gizmo?: import("./PreviewGizmo").CSPreviewGizmo,
): { Disconnect(): void; Orbit(yaw: number, pitch: number): void; Pan(right: number, up: number): void; Zoom(factor: number): void; } {
	const api = {
		Disconnect(): void {},
		Orbit: change.Orbit,
		Pan: change.Pan,
		Zoom: change.Zoom,
	};
	if (typeof canvas.addEventListener !== "function") return api;
	let drag: { x: number; y: number; mode: "orbit" | "pan" | "gizmo" | "dolly" | "look" | "forward"; moved: boolean; pick: boolean; } | null = null;
	let buttons = 0, speed = 8, flight = 0, previous = 0;
	let suppressMenu = false;
	const keys = new Set<string>();
	const axes: Record<string, string> = {
		KeyW: "w", ArrowUp: "w", Numpad8: "w", KeyS: "s", ArrowDown: "s", Numpad2: "s",
		KeyA: "a", ArrowLeft: "a", Numpad4: "a", KeyD: "d", ArrowRight: "d", Numpad6: "d",
		KeyE: "e", PageUp: "e", Numpad9: "e", KeyQ: "q", PageDown: "q", Numpad7: "q",
		KeyR: "r", KeyF: "f", KeyZ: "z", Numpad1: "z", KeyC: "c", Numpad3: "c",
	};
	const tick = (time: number): void => {
		flight = 0;
		if (!(buttons & 2) || !keys.size) { previous = 0; return; }
		const step = speed * (previous ? Math.min(0.05, (time - previous) / 1000) : 0);
		previous = time;
		const axis = (positive: string, negative: string): number => Number([...keys].some((code) => axes[code] === positive)) - Number([...keys].some((code) => axes[code] === negative));
		const forward = axis("w", "s"), right = axis("d", "a"), up = axis("e", "q"), local = axis("r", "f");
		if (step && (forward || right || up || local)) change.Fly(forward * step, right * step, up * step, local * step);
		const lens = axis("z", "c");
		if (lens) change.Fov(lens * step * 0.1);
		flight = requestAnimationFrame(tick);
	};
	const down = (event: PointerEvent): void => {
		buttons = event.buttons;
		if (event.button === 2) suppressMenu = event.altKey;
		if (gizmo?.FreeActive) {
			if (event.button === 0) gizmo.End();
			else if (event.button === 2) { suppressMenu = true; gizmo.Cancel(); }
			event.preventDefault();
			return;
		}
		if (drag) return;

		const orbit = event.button === 0 && !event.shiftKey;
		const mode = !gizmo ? (orbit ? "orbit" : "pan")
			: event.altKey ? (event.button === 0 ? "orbit" : event.button === 2 ? "dolly" : "pan")
				: event.button === 2 ? "look" : event.button === 0 ? "forward" : "pan";
		drag = { x: event.clientX, y: event.clientY, mode: gizmo?.Begin(event) ? "gizmo" : mode, moved: false, pick: event.button === 0 && !event.altKey };
		if (drag.mode === "look") cursor.Begin();
		else canvas.setPointerCapture?.(event.pointerId);
	};
	const move = (event: PointerEvent): void => {
		buttons = event.buttons;
		gizmo?.FreePointer({ x: event.clientX, y: event.clientY, precision: event.shiftKey, invertSnap: event.ctrlKey });
		if (!drag) return;
		const dx = cursor.Locked ? event.movementX : event.clientX - drag.x;
		const dy = cursor.Locked ? event.movementY : event.clientY - drag.y;
		if (gizmo && !drag.moved && !cursor.Locked && Math.hypot(dx, dy) < 3) return;
		if (!dx && !dy) return;
		if (buttons & 2) suppressMenu = true;
		drag = { ...drag, x: event.clientX, y: event.clientY, moved: true };
		if (drag.mode === "gizmo") gizmo?.Drag(event);
		else if ((buttons & 3) === 3) change.Pan(-dx * 0.015, dy * 0.015);
		else if (drag.mode === "orbit") change.Orbit(dx * 0.005, dy * 0.005);
		else if (drag.mode === "dolly") change.Zoom(Math.exp((dx + dy) * 0.008));
		else if (drag.mode === "look") change.Look(-dx * 0.005, dy * 0.005);
		else if (drag.mode === "forward") { change.Look(-dx * 0.005, 0); change.Fly(-dy * 0.08, 0, 0); }
		else change.Pan(-dx * 0.01, dy * 0.01);
	};
	const up = (event: MouseEvent): void => {
		buttons = event.buttons;
		if (!(buttons & 2)) { keys.clear(); cursor.End(); }
		const finished = drag;
		drag = null;
		if (finished?.mode === "gizmo") gizmo?.End();
		else if (finished?.pick && !finished.moved) gizmo?.Pick(event);
	};
	// Pointer Events only emit pointerup when the final mouse button is released.
	const rightUp = (event: MouseEvent): void => { if (event.button === 2) up(event); };
	const abort = (): void => { drag = null; buttons = 0; keys.clear(); previous = 0; if (flight) cancelAnimationFrame(flight); flight = 0; cursor.End(); gizmo?.Cancel(); };
	const cursor = new CSFlyCursorCapture(canvas, abort);
	const visibility = (): void => { if (canvas.ownerDocument?.hidden) abort(); };
	const wheel = (event: WheelEvent): void => {
		event.preventDefault();
		if (drag?.mode === "gizmo" || gizmo?.FreeActive) return;
		if (buttons & 2) speed = Math.max(0.25, Math.min(256, speed * (event.deltaY > 0 ? 0.8 : 1.25)));
		else if (gizmo) change.Fly(event.deltaY > 0 ? -speed * 0.3 : speed * 0.3, 0, 0);
		else change.Zoom(event.deltaY > 0 ? 1.1 : 0.9);
	};
	const key = (event: KeyboardEvent): void => {
		if ((buttons & 2) && axes[event.code] && !event.ctrlKey && !event.metaKey && !event.altKey) {
			suppressMenu = true;
			keys.add(event.code);
			if (!flight) flight = requestAnimationFrame(tick);
			event.preventDefault(); event.stopImmediatePropagation();
			return;
		}
		if (gizmo?.FreeKey(event)) { event.preventDefault(); event.stopImmediatePropagation(); return; }
		const code = event.code && event.code !== "Unidentified" ? event.code : event.key === " " ? "Space" : event.key === "-" || event.key === "_" ? "Minus" : event.key === "=" || event.key === "+" ? "Equal" : event.key;
		if ((code === "Escape" || event.key === "Escape") && drag) {
			event.preventDefault();
			event.stopPropagation();
			abort();
			return;
		}
		const panKey = event.shiftKey;
		if (code === "ArrowLeft") { event.preventDefault(); if (panKey) change.Pan(-0.5, 0); else change.Orbit(0.08, 0); }
		else if (code === "ArrowRight") { event.preventDefault(); if (panKey) change.Pan(0.5, 0); else change.Orbit(-0.08, 0); }
		else if (code === "ArrowUp") { event.preventDefault(); if (panKey) change.Pan(0, 0.5); else change.Orbit(0, -0.08); }
		else if (code === "ArrowDown") { event.preventDefault(); if (panKey) change.Pan(0, -0.5); else change.Orbit(0, 0.08); }
		else if (code === "Minus" || code === "NumpadSubtract") { event.preventDefault(); change.Zoom(1.1); }
		else if (code === "Equal" || code === "NumpadAdd") { event.preventDefault(); change.Zoom(0.9); }
	};
	const keyUp = (event: KeyboardEvent): void => { keys.delete(event.code); };
	const menu = (event: Event): void => {
		event.preventDefault();
		if (suppressMenu) { suppressMenu = false; event.stopImmediatePropagation(); }
	};
	canvas.addEventListener("pointerdown", down);
	canvas.addEventListener("pointermove", move);
	canvas.addEventListener("pointerup", up);
	canvas.addEventListener("mouseup", rightUp);
	canvas.addEventListener("pointercancel", abort);
	canvas.addEventListener("lostpointercapture", abort);
	canvas.addEventListener("wheel", wheel, { passive: false });
	canvas.addEventListener("keydown", key, true);
	canvas.addEventListener("keyup", keyUp);
	canvas.addEventListener("blur", abort);
	canvas.ownerDocument?.defaultView?.addEventListener("blur", abort);
	canvas.ownerDocument?.addEventListener("visibilitychange", visibility);
	canvas.addEventListener("contextmenu", menu, true);
	api.Disconnect = () => {
		canvas.removeEventListener("pointerdown", down);
		canvas.removeEventListener("pointermove", move);
		canvas.removeEventListener("pointerup", up);
		canvas.removeEventListener("mouseup", rightUp);
		canvas.removeEventListener("pointercancel", abort);
		canvas.removeEventListener("lostpointercapture", abort);
		canvas.removeEventListener("wheel", wheel);
		canvas.removeEventListener("keydown", key, true);
		canvas.removeEventListener("keyup", keyUp);
		canvas.removeEventListener("blur", abort);
		canvas.ownerDocument?.defaultView?.removeEventListener("blur", abort);
		canvas.ownerDocument?.removeEventListener("visibilitychange", visibility);
		abort(); cursor.Dispose();
		canvas.removeEventListener("contextmenu", menu, true);
		if (flight) cancelAnimationFrame(flight);
	};
	return api;
}

function observeElement(canvas: HTMLCanvasElement, onResize: () => void): { disconnect(): void; } {
	if (typeof ResizeObserver === "undefined") return { disconnect(): void {} };
	const observer = new ResizeObserver(() => onResize());
	observer.observe(canvas);
	return { disconnect: () => observer.disconnect() };
}

// Compatibility exports for existing editor consumers.
export type {
	FViewportMark as ViewportMark,
	IViewportRenderer as ViewportRenderer,
	IViewportScene as ViewportScene,
	IViewportDependencies as ViewportDeps,
	FViewportCancellation as ViewportCancel,
	IEditorViewport as EditorView,
};
