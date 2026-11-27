import type {
	FMeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import { ERendMesh } from "../../Workers/Common/CommonEnums";
import { Meshes } from "../Core/Shapes";
import { IsMapModelPath } from "../Projects/MapModelPath";

export const MapMeshPresets = ["Box", "Sphere", "Capsule", "Cylinder"] as const;
export type EMapMeshPreset = typeof MapMeshPresets[number];

/** The map's mesh descriptor is shared by gameplay and the editor viewport. */
export function ResolveMapMesh(
	preset: unknown, model: unknown,
): FMeshDescriptor | null {
	if ( typeof model === "string" && model.length ) {
		if ( !IsMapModelPath( model ) ) {
			return null;
		}
		const parts = model.split( "/" );

		return {
			shape: ERendMesh.Gltf,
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
