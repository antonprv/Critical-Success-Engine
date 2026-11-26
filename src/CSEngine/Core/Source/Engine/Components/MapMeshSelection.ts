import type {
	MeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import { RendMesh } from "../../Workers/Common/CommonEnums";
import { Meshes } from "../Core/Shapes";

export const MapMeshPresets = ["Box", "Sphere", "Capsule", "Cylinder"] as const;
export type EMapMeshPreset = typeof MapMeshPresets[number];

/** The map's mesh descriptor is shared by gameplay and the editor viewport. */
export function ResolveMapMesh(
	preset: unknown, model: unknown,
): MeshDescriptor | null {
	if ( typeof model === "string" && model.length ) {
		const parts = model.split( "/" );

		if ( parts[0] !== "Content" || parts.length < 2
		|| !/\.gltf$/i.test( model )
			|| parts.some( ( part ) => !part || part === "." || part === ".." )
			|| /[\\%?#]/.test( model ) ) {
			return null;
		}
		return {
			shape: RendMesh.Gltf,
			sceneFilename: parts.pop()!,
			rootUrl: parts.join( "/" ) + "/",
		};
	}
	switch ( preset ) {
		case "Box": return Meshes.Box( 1, 1, 1 );
		case "Sphere": return Meshes.Sphere( 0.5 );
		case "Capsule": return Meshes.Capsule( 0.25, 1 );
		case "Cylinder": return Meshes.Cylinder( 0.5, 1 );
		default: return null;
	}
}
