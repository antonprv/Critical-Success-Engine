export type FLightingQuality = "Preview" | "Test" | "Production";
export const LightingInputs = [
	"geometry", "materials", "lights", "uv", "settings",
] as const;
export type FLightingHashes = Readonly<Record<typeof LightingInputs[number], string>>;

export interface FBakedProbeField {
	readonly path: string;
	readonly size: readonly [number, number, number];
	readonly origin: readonly [number, number, number];
	readonly spacing: readonly [number, number, number];
	readonly band: 1 | 2;
	readonly signedRange: number;
	readonly depth?: { readonly path: string; readonly far: number; };
}

export interface FBakedLightingManifest {
	readonly probeField?: FBakedProbeField;
	readonly version: 1;
	readonly solver: string;
	readonly quality: FLightingQuality;
	readonly hashes: FLightingHashes;
	readonly coverage: number;
	readonly complete: boolean;
	readonly textures: readonly { path: string; hash: string; }[];
}

function RecordOf( value: unknown ): Record<string, unknown> {
	if ( typeof value !== "object" || value === null || Array.isArray( value ) ) {
		throw new TypeError( "Expected a baked lighting record" );
	}
	return value as Record<string, unknown>;
}

function Hash( value: unknown ): string {
	if ( typeof value !== "string" || !/^[a-f0-9]{64}$/.test( value ) ) {
		throw new TypeError( "Expected a lowercase SHA-256 lighting hash" );
	}
	return value;
}

function ProbeTriple( value: unknown, valid: ( n: number ) => boolean ) {
	if ( !Array.isArray( value ) || value.length !== 3
		|| !value.every( n => typeof n === "number" && valid( n ) ) ) {
		throw new TypeError( "Invalid baked probe field vector" );
	}
	return Object.freeze( [value[0], value[1], value[2]] as [number, number, number] );
}

function ReadProbeField( value: unknown, paths: ReadonlySet<string> ): FBakedProbeField {
	const { path, size, origin, spacing, band, signedRange, depth } = RecordOf( value );
	if ( typeof path !== "string" || !paths.has( path ) || (band !== 1 && band !== 2)
		|| typeof signedRange !== "number" || !Number.isFinite( signedRange ) || signedRange <= 0 ) {
		throw new TypeError( "Invalid baked probe field atlas" );
	}
	const visibility = depth === undefined ? undefined : RecordOf( depth );
	if ( visibility && (band !== 2 || typeof visibility.path !== "string"
		|| visibility.path === path || !paths.has( visibility.path )
		|| typeof visibility.far !== "number" || !Number.isFinite( visibility.far ) || visibility.far <= 0) ) {
		throw new TypeError( "Invalid baked probe depth atlas" );
	}
	return Object.freeze( {
		path, band, signedRange,
		...(visibility && { depth: Object.freeze( { path: visibility.path as string, far: visibility.far as number } ) }),
		size: ProbeTriple( size, n => Number.isSafeInteger( n ) && n > 0 ),
		origin: ProbeTriple( origin, Number.isFinite ),
		spacing: ProbeTriple( spacing, n => Number.isFinite( n ) && n > 0 ),
	} );
}

/** Reads the metadata of a generated .cselight file. */
export function ReadBakedLightingManifest( text: string ): FBakedLightingManifest {
	const { version, solver, quality, hashes, coverage, complete, textures, probeField } =
		RecordOf( JSON.parse( text ) );
	if ( version !== 1 || typeof solver !== "string" || !solver.trim()
		|| (quality !== "Preview" && quality !== "Test" && quality !== "Production")
		|| typeof coverage !== "number" || coverage < 0 || coverage > 1
		|| typeof complete !== "boolean" || !Array.isArray( textures ) ) {
		throw new TypeError( "Invalid baked lighting manifest" );
	}
	const inputs = RecordOf( hashes );
	const paths = new Set<string>();
	const payloads = textures.map( ( texture: unknown ) => {
		const { path, hash } = RecordOf( texture );
		if ( typeof path !== "string" || !/^[\w-]+(?:\/[\w-]+)*\.ktx2$/.test( path )
			|| paths.has( path ) ) {
			throw new TypeError( "Invalid or duplicate baked lighting texture path" );
		}
		paths.add( path );
		return Object.freeze( { path, hash: Hash( hash ) } );
	} );
	if ( complete && (coverage !== 1 || payloads.length === 0) ) {
		throw new TypeError( "Completed lighting requires full coverage and textures" );
	}
	return Object.freeze( {
		version, solver, quality, coverage, complete,
		hashes: Object.freeze( {
			geometry: Hash( inputs["geometry"] ), materials: Hash( inputs["materials"] ),
			lights: Hash( inputs["lights"] ), uv: Hash( inputs["uv"] ),
			settings: Hash( inputs["settings"] ),
		} ),
		textures: Object.freeze( payloads ),
		...(probeField === undefined ? {} : { probeField: ReadProbeField( probeField, paths ) }),
	} );
}

/** Checks metadata compatibility before any texture is loaded. */
export function IsCurrentLighting(
	bake: FBakedLightingManifest,
	expected: Pick<FBakedLightingManifest, "solver" | "quality" | "hashes">,
): boolean {
	return bake.complete && bake.solver === expected.solver
		&& bake.quality === expected.quality
		&& LightingInputs.every( key => bake.hashes[key] === expected.hashes[key] );
}
export { LoadBakedLightingTextures } from "./LoadTextures.ts";
export { DecodeBakedLightingTextures } from "./DecodeTextures.ts";
export { ApplyBakedSurfaceLightmap, ApplyCompiledMapLightmap } from "./SurfaceLightmap.ts";

/** @deprecated Use FLightingQuality. */
export type { FLightingQuality as LightingQuality };
/** @deprecated Use FLightingHashes. */
export type { FLightingHashes as LightingHashes };
/** @deprecated Use FBakedProbeField. */
export type { FBakedProbeField as BakedProbeField };
/** @deprecated Use FBakedLightingManifest. */
export type { FBakedLightingManifest as BakedLightingManifest };
