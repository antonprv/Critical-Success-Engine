import { readFileSync, realpathSync, statSync } from "node:fs";
import {
	basename,
	dirname,
	isAbsolute,
	relative,
	resolve,
	sep,
} from "node:path";
import { InspectModelImport } from "../Source/Engine/Projects/GltfImport.ts";
import { DefaultComponentDisplayName } from "../Source/Engine/Core/ComponentNames.ts";
import { IsMapModelPath } from "../Source/Engine/Projects/MapModelPath.ts";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument.ts";
import type { FProjectMapAsset } from "./ProjectMapAssets.ts";

function ResolveContentFile( root: string, path: string ): string {
	const content = realpathSync( resolve( root, "Content" ) );
	const file = realpathSync( resolve( root, path ) );
	const fromContent = relative( content, file );

	if ( content !== resolve( realpathSync( root ), "Content" )
		|| fromContent === ".." || fromContent.startsWith( ".." + sep )
		|| isAbsolute( fromContent ) || !statSync( file ).isFile() ) {
		throw new Error( `Model asset must stay within Content: "${ path }"` );
	}
	return file;
}

/** Collects model resources at the same URLs used by the project renderer. */
export function ReadProjectMapModels(
	maps: readonly FProjectMapAsset[],
): Map<string, string> {
	const assets = new Map<string, string>();

	for ( const { file, projectDirectory } of maps ) {
		const map = ReadMapDocument( readFileSync( file, "utf8" ) );

		for ( const entity of map.entities ) {
			for ( const { type, props } of entity.components ) {
				const label = DefaultComponentDisplayName( type );
				const collisionModel = label === "Static Body"
					|| label === "Kinematic Body";
				const path = label === "Mesh Renderer" ? props["Model"]
					: collisionModel && props["CollisionMode"] !== "Convex"
						&& IsMapModelPath( props["CollisionShape"] )
						? props["CollisionShape"] : undefined;

				if ( !path ) {
					continue;
				}

				if ( !IsMapModelPath( path ) ) {
					throw new Error(
						`Invalid glTF model on "${ entity.name }"`,
					);
				}
				const source = ResolveContentFile( projectDirectory, path );
				const result = InspectModelImport(
					basename( path ),
					readFileSync( source ),
				);

				if ( "Error" in result ) {
					throw new Error( `${ path }: ${ result.Error }` );
				}
				for ( const asset of [path, ...result.Dependencies.map(
					( dependency ) => `${ dirname( path ) }/${ dependency }`,
				)] ) {
					const normalized = asset.replaceAll( "\\", "/" );
					const file = ResolveContentFile(
						projectDirectory,
						normalized,
					);
					const previous = assets.get( normalized );

					if ( previous && previous !== file ) {
						throw new Error(
							`Conflicting map model asset "${ normalized }"`,
						);
					}
					assets.set( normalized, file );
				}
			}
		}
	}
	return assets;
}
