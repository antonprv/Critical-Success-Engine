/** Binds a decoded irradiance texture to a lit material's indirect light slot. */
export function ApplyBakedSurfaceLightmap<T>(
	material: { lightMap: T | null; lightMapIntensity: number; needsUpdate: boolean; },
	textures: ReadonlyMap<string, T>,
	path: string,
	intensity = 1,
): void {
	if ( !Number.isFinite( intensity ) || intensity < 0 ) {
		throw new RangeError( "Invalid baked lightmap intensity" );
	}
	const texture = textures.get( path );
	if ( texture === undefined ) {
		throw new Error( `Missing baked lightmap "${ path }"` );
	}
	material.lightMap = texture;
	material.lightMapIntensity = intensity;
	material.needsUpdate = true;
}
