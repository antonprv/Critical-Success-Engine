// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FComponentManifest } from "./EntityManifest";

/** Prepare only components with an explicit conversion contract. */
export function PrepareComponentCoordinates(
	component: FComponentManifest,
	inheritedVersion: 1 | 2 = 1,
): FComponentManifest {
	const version = component.coordinateVersion ?? inheritedVersion;
	const { type, props } = component;

	if ( version !== 1 && version !== 2 ) {
		throw new Error(
			`Component "${ type.name }" has an unsupported coordinate version.`,
		);
	}
	const target = type.ToNativeSceneProps
		? 2
		: type.ToLegacySceneProps
			? 1
			: version;
	const convert = target === 2
		? type.ToNativeSceneProps
		: type.ToLegacySceneProps;

	return {
		...component,
		coordinateVersion: target,
		...( props && version !== target && convert
			&& { props: convert.call( type, props ) } ),
	};
}
