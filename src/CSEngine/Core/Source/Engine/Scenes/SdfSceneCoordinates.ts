// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ESdfShape, type FSdfEditInit, type FSdfSceneDescriptor } from "@cse/sdf";
import {
	BlenderToLegacyRotation, BlenderToLegacyVector,
} from "../Math/WorldBasis";

/** A scene's SDF authoring basis is independent of its entity poses. */
export type FSdfSceneSource = FSdfSceneDescriptor & {
	/** 1 (default): Y up. 2: Blender, Z up. */
	coordinateVersion?: 1 | 2;
};

type FSdfShapeParams = NonNullable<FSdfEditInit["Params"]>;

/** Local axis sizes swap Y/Z. Scalar shape parameters keep their order. */
export function ReorientSdfParams(
	shape: ESdfShape, params: FSdfShapeParams,
): FSdfShapeParams {
	return shape === ESdfShape.Box || shape === ESdfShape.RoundBox
		|| shape === ESdfShape.Ellipsoid
		? [params[0], params[2], params[1], params[3]] : [...params];
}

type FSdfVolumeBounds = NonNullable<FSdfSceneDescriptor["VolumeBounds"]>;
type FSdfSceneBase = FSdfSceneDescriptor["Base"];

function LegacyBounds( [minX, minY, minZ, maxX, maxY, maxZ]: FSdfVolumeBounds ): FSdfVolumeBounds {
	return [
		...BlenderToLegacyVector( [minX, maxY, minZ] ),
		...BlenderToLegacyVector( [maxX, minY, maxZ] ),
	];
}

type FSdfSpatialInit = Pick<
	FSdfEditInit,
	"Shape" | "Position" | "Rotation" | "Params"
>;

export function ToWorkerEdit<T extends FSdfSpatialInit>( edit: T ): T {
	return {
		...edit,
		...( edit.Position
			&& { Position: BlenderToLegacyVector( edit.Position ) } ),
		...( edit.Rotation
			&& { Rotation: BlenderToLegacyRotation( edit.Rotation ) } ),
		...( edit.Params
			&& { Params: ReorientSdfParams( edit.Shape, edit.Params ) } ),
	};
}

function LegacyBase( base: FSdfSceneBase ): FSdfSceneBase {
	if ( "Bake" in base ) {
		return { Bake: {
			...base.Bake,
			Bounds: LegacyBounds( base.Bake.Bounds ),
			Edits: base.Bake.Edits.map( ToWorkerEdit ),
		} };
	}
	if ( "Analytic" in base ) {
		const analytic = base.Analytic;

		if ( analytic.Kind === "Mandelbulb" && analytic.Options?.Center ) {
			return { ...base, Analytic: { ...analytic, Options: {
				...analytic.Options,
				Center: BlenderToLegacyVector( analytic.Options.Center ),
			} } };
		}
		const frame = analytic.Kind === "Formula"
			? analytic.Options.Frame
			: undefined;

		if ( analytic.Kind === "Formula" && frame?.Center ) {
			return { ...base, Analytic: { ...analytic, Options: {
				...analytic.Options,
				Frame: {
					...frame,
					Center: BlenderToLegacyVector( frame.Center ),
				},
			} } };
		}
	}
	return base;
}

/** Prepare version-1 data for the SDF client without editing the source. */
export function ToWorkerSdfScene( {
	coordinateVersion = 1, ...scene
}: FSdfSceneSource ): FSdfSceneDescriptor {
	if ( coordinateVersion === 1 ) {
		return scene;
	}
	if ( coordinateVersion !== 2 ) {
		throw new Error( "Unsupported SDF scene coordinate version." );
	}
	const { Start, VolumeBounds, Grass } = scene;
	const result: FSdfSceneDescriptor = {
		...scene,
		Base: LegacyBase( scene.Base ),
	};

	if ( Start ) {
		result.Start = BlenderToLegacyVector( Start );
	}
	if ( VolumeBounds ) {
		result.VolumeBounds = LegacyBounds( VolumeBounds );
	}
	if ( Grass ) {
		const [minX, minY, maxX, maxY] = Grass.Bounds;
		const [, , minZ] = BlenderToLegacyVector( [0, maxY, 0] );
		const [, , maxZ] = BlenderToLegacyVector( [0, minY, 0] );

		result.Grass = { ...Grass, Bounds: [minX, minZ, maxX, maxZ] };
	}
	return result;
}

/** @deprecated Use FSdfSceneSource. */
export type { FSdfSceneSource as SdfSceneSource };
