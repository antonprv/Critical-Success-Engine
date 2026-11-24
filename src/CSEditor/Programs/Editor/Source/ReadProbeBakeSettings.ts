type Triple = [number, number, number];

function TripleOf( value: unknown, valid: ( component: number ) => boolean ): Triple {
	if ( !Array.isArray( value ) || value.length !== 3
		|| !value.every( component => typeof component === "number" && valid( component ) ) ) {
		throw new TypeError( "Invalid probe bake vector" );
	}
	return [value[0], value[1], value[2]];
}

/** Reads explicit versioned settings for a static map region from .csebake JSON. */
export function ReadProbeBakeSettings( text: string ) {
	const value = JSON.parse( text );
	if ( value?.version !== 1 || typeof value.map !== "string" || !value.map.startsWith( "Content/" )
		|| !value.map.endsWith( ".cselevelbin" ) || value.map.split( "/" )
			.some( ( part: string ) => !part || part === "." || part === ".." || part.includes( "\\" ) )
		|| !["Preview", "Test", "Production"].includes( value.quality )
		|| (value.band !== 1 && value.band !== 2)
		|| !Number.isSafeInteger( value.captureSize ) || value.captureSize < 1
		|| !Number.isFinite( value.near ) || value.near <= 0
		|| !Number.isFinite( value.far ) || value.far <= value.near
		|| !Number.isFinite( value.signedRange ) || value.signedRange <= 0 ) {
		throw new TypeError( "Invalid probe bake settings" );
	}
	const size = TripleOf( value.size, n => Number.isSafeInteger( n ) && n > 0 );
	const origin = TripleOf( value.origin, Number.isFinite );
	const spacing = TripleOf( value.spacing, n => Number.isFinite( n ) && n > 0 );
	return {
		map: value.map as string, quality: value.quality as "Preview" | "Test" | "Production",
		grid: { size, origin, spacing, band: value.band as 1 | 2 },
		capture: { size: value.captureSize as number, near: value.near as number, far: value.far as number },
		signedRange: value.signedRange as number,
	};
}
