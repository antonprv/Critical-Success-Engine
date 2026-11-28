type FProbeBakeSettingsTriple = [number, number, number];

const PresetsV1 = {
	Preview: { captureSize: 8, gridSize: 2 },
	Test: { captureSize: 16, gridSize: 3 },
	Production: { captureSize: 32, gridSize: 4 },
} as const;

function TripleOf( value: unknown, valid: ( component: number ) => boolean ): FProbeBakeSettingsTriple {
	if ( !Array.isArray( value ) || value.length !== 3
		|| !value.every( component => typeof component === "number" && valid( component ) ) ) {
		throw new TypeError( "Invalid probe bake vector" );
	}
	return [value[0], value[1], value[2]];
}

function ReadLighting( value: unknown ) {
	if ( typeof value !== "object" || value === null || Array.isArray( value ) ) {
		throw new TypeError( "Invalid probe bake lighting" );
	}
	const { towardLight, irradiance, fallback, materials } = value as Record<string, unknown>;
	const direction = TripleOf( towardLight, Number.isFinite );
	if ( !Number.isFinite( Math.hypot( ...direction ) ) || !direction.some( component => component !== 0 ) ) {
		throw new TypeError( "Invalid directional bake light" );
	}
	if ( typeof materials !== "object" || materials === null || Array.isArray( materials ) ) {
		throw new TypeError( "Invalid probe bake materials" );
	}
	const albedo = ( rgb: unknown ) => TripleOf( rgb, component => component >= 0 && component <= 1 );
	return {
		towardLight: direction,
		irradiance: TripleOf( irradiance, component => Number.isFinite( component ) && component >= 0 ),
		fallback: albedo( fallback ),
		materials: Object.fromEntries( Object.entries( materials ).sort( ( [a], [b] ) => a < b ? -1 : Number( a > b ) )
			.map( ( [id, rgb] ) => [id, albedo( rgb )] ) ),
	};
}

/** Resolves versioned settings for a static map region from .csebake JSON. */
export function ReadProbeBakeSettings( text: string ) {
	const value = JSON.parse( text );
	if ( value?.version !== 1 || typeof value.map !== "string" || !value.map.startsWith( "Content/" )
		|| !value.map.endsWith( ".cselevelbin" ) || value.map.split( "/" )
			.some( ( part: string ) => !part || part === "." || part === ".." || part.includes( "\\" ) )
		|| typeof value.quality !== "string"
		|| !Object.hasOwn( PresetsV1, value.quality )
		|| (value.band !== 1 && value.band !== 2)
		|| (value.captureSize !== undefined
			&& (!Number.isSafeInteger( value.captureSize ) || value.captureSize < 1))
		|| !Number.isFinite( value.near ) || value.near <= 0
		|| !Number.isFinite( value.far ) || value.far <= value.near
		|| !Number.isFinite( value.signedRange ) || value.signedRange <= 0 ) {
		throw new TypeError( "Invalid probe bake settings" );
	}
	const quality = value.quality as keyof typeof PresetsV1;
	const preset = PresetsV1[quality];
	if ( value.extent !== undefined && (value.size !== undefined || value.spacing !== undefined) ) {
		throw new TypeError( "Probe bake extent cannot be combined with size or spacing" );
	}
	const positive = ( n: number ) => Number.isFinite( n ) && n > 0;
	const extent = value.extent === undefined ? undefined : TripleOf( value.extent, positive );
	const count = preset.gridSize;
	const size: FProbeBakeSettingsTriple = extent ? [count, count, count]
		: TripleOf( value.size, n => Number.isSafeInteger( n ) && n > 0 );
	const origin = TripleOf( value.origin, Number.isFinite );
	const spacing = TripleOf(
		extent ? extent.map( n => n / (count - 1) ) : value.spacing, positive,
	);
	const captureSize = value.captureSize === undefined
		? preset.captureSize : value.captureSize as number;
	return {
		map: value.map as string, quality,
		grid: { size, origin, spacing, band: value.band as 1 | 2 },
		capture: { size: captureSize, near: value.near as number, far: value.far as number },
		signedRange: value.signedRange as number,
		...(value.lighting === undefined ? {} : { lighting: ReadLighting( value.lighting ) }),
	};
}
