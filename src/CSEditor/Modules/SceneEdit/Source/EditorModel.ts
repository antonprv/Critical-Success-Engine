// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsModel } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsModels";
import type { Material, Mesh, Texture } from "three/webgpu";

/** A project Content reference becomes a same-origin asset URL. */
export function EditorModelUrl(root: string, filename: string): string | null {
	const path = (root + filename).replaceAll("\\", "/");
	if (!path.startsWith("Content/") || !/\.(gltf|glb)$/i.test(path)) return null;
	const parts = path.slice("Content/".length).split("/");
	if (parts.some((part) => !part || part === "." || part === ".." || /[%?#:]/.test(part))) return null;
	return `/cse-assets/${parts.map(encodeURIComponent).join("/")}`;
}

/** The model owns its imported geometry, materials and textures. */
export function DisposeEditorModel(model: CsModel): void {
	const geometries = new Set<{ dispose(): void; }>();
	const materials = new Set<Material>();
	const textures = new Set<Texture>();
	model.Root.traverse((node) => {
		const mesh = node as Mesh;
		if (!mesh.isMesh) return;
		if (mesh.geometry) geometries.add(mesh.geometry);
		for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (material) materials.add(material);
	});
	for (const material of materials) {
		for (const value of Object.values(material)) if (value && typeof value === "object" && (value as Texture).isTexture) textures.add(value as Texture);
		material.dispose();
	}
	for (const texture of textures) texture.dispose();
	for (const geometry of geometries) geometry.dispose();
}
