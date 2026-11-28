// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Box3, PerspectiveCamera, Quaternion, Ray, Raycaster, Sphere, Vector2, Vector3 } from "three/webgpu";
import type { FViewportMark } from "./EditorViewport";

import type { FPreviewSnapTarget } from "./PreviewSnapOptions";

/** Finds snap features on the same box and sphere geometry used by Scene Preview picking. */
export function SnapPoint(
	target: FPreviewSnapTarget, marks: readonly FViewportMark[], selected: FViewportMark,
	camera: PerspectiveCamera, pointer: Vector2, width: number, height: number,
): Vector3 | undefined {
	const caster = new Raycaster();
	caster.setFromCamera(new Vector2(2 * pointer.x / width - 1, 1 - 2 * pointer.y / height), camera);
	let best: Vector3 | undefined;
	let score = 16;
	let depth = Infinity;
	const origin = new Vector3(selected.X, selected.Y, selected.Z);
	const screen = (point: Vector3): Vector2 | undefined => {
		const clip = point.clone().project(camera);
		if (clip.z < -1 || clip.z > 1) return undefined;
		return new Vector2((clip.x + 1) * width / 2, (1 - clip.y) * height / 2);
	};
	const offer = (point: Vector3): void => {
		const at = screen(point);
		if (!at) return;
		const distance = at.distanceTo(pointer);
		const near = camera.position.distanceToSquared(point);
		if (distance < score || (distance === score && near < depth)) {
			score = distance; depth = near; best = point;
		}
	};
	for (const [index, mark] of marks.entries()) {
		if (mark.Name === selected.Name) continue;
		const position = new Vector3(mark.X, mark.Y, mark.Z);
		if (target === "origin") { offer(position); continue; }
		const rotation = new Quaternion(...(mark.Rotation ?? [0, 0, 0, 1]));
		const inverse = rotation.clone().invert();
		const ray = new Ray(caster.ray.origin.clone().sub(position).applyQuaternion(inverse), caster.ray.direction.clone().applyQuaternion(inverse));
		const world = (point: Vector3): Vector3 => point.applyQuaternion(rotation).add(position);
		const size = mark.Size ?? (index % 2 === 0 ? [1, 1, 1] : undefined);
		const half = size ? new Vector3(...size).multiplyScalar(0.5) : undefined;
		if (target === "face" || target === "face-center" || target === "volume") {
			const hit = half
				? ray.intersectBox(new Box3(half.clone().negate(), half), new Vector3())
				: ray.intersectSphere(new Sphere(new Vector3(), 0.5), new Vector3());
			if (!hit) continue;
			if (target === "volume") {
				const back = new Ray(ray.origin.clone().addScaledVector(ray.direction, camera.far), ray.direction.clone().negate());
				const exit = half
					? back.intersectBox(new Box3(half.clone().negate(), half), new Vector3())
					: back.intersectSphere(new Sphere(new Vector3(), 0.5), new Vector3());
				if (exit) hit.lerp(exit, 0.5);
			}
			if (target === "face-center" && half) {
				let axis = 0;
				for (let i = 1; i < 3; i++) if (Math.abs(hit.getComponent(i) / half.getComponent(i)) > Math.abs(hit.getComponent(axis) / half.getComponent(axis))) axis = i;
				const coordinate = hit.getComponent(axis);
				hit.set(0, 0, 0).setComponent(axis, coordinate);
			}
			offer(world(hit));
			continue;
		}
		if (!half) continue;
		const vertices = Array.from({ length: 8 }, (_, i) => world(new Vector3(
			(i & 1) ? half.x : -half.x, (i & 2) ? half.y : -half.y, (i & 4) ? half.z : -half.z,
		)));
		if (target === "vertex") { for (const point of vertices) offer(point); continue; }
		for (const [i, from] of vertices.entries()) for (const mask of [1, 2, 4]) {
			if (i & mask) continue;
			const to = vertices[i | mask]!;
			if (target === "edge-center") { offer(from.clone().lerp(to, 0.5)); continue; }
			if (target === "edge-perpendicular") {
				const edge = to.clone().sub(from);
				const t = origin.clone().sub(from).dot(edge) / edge.lengthSq();
				if (t >= 0 && t <= 1) offer(from.clone().lerp(to, t));
				continue;
			}
			const a = screen(from), b = screen(to);
			if (!a || !b) continue;
			const edge = b.sub(a);
			const t = Math.max(0, Math.min(1, pointer.clone().sub(a).dot(edge) / Math.max(1e-8, edge.lengthSq())));
			const za = -from.clone().applyMatrix4(camera.matrixWorldInverse).z;
			const zb = -to.clone().applyMatrix4(camera.matrixWorldInverse).z;
			offer(from.clone().lerp(to, t * zb / ((1 - t) * za + t * zb)));
		}
	}
	return best;
}
