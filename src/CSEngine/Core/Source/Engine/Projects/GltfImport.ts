// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Inspects a glTF or GLB and lists safe project-relative dependencies. */
export function InspectModelImport( name: string, bytes: Uint8Array ): {
	Dependencies: string[]
} | { Error: string } {
	if ( !/^[^\\/%?#:<>"|*\x00-\x1f]+\.(gltf|glb)$/i.test( name )
	|| !name.replace( /\.(gltf|glb)$/i, "" ).trim()
		|| /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test( name ) ) {
		return {
			Error: "Choose a glTF or GLB file with a supported name.",
		};
	}
	let json: string;

	try {
		if ( /\.glb$/i.test( name ) ) {
			if ( bytes.length < 20 ) {
				return {
					Error: "That GLB file is incomplete.",
				};
			}
			const view = new DataView(
				bytes.buffer,
				bytes.byteOffset,
				bytes.byteLength,
			);

			if ( view.getUint32( 0, true ) !== 0x46546c67
				|| view.getUint32( 4, true ) !== 2
				|| view.getUint32( 8, true ) !== bytes.length ) {
				return {
					Error: "That GLB file is invalid.",
				};
			}
			const length = view.getUint32( 12, true );

			if ( view.getUint32( 16, true ) !== 0x4e4f534a
				|| length % 4 !== 0
				|| length > bytes.length - 20 ) {
				return {
					Error: "That GLB file is invalid.",
				};
			}
			json = new TextDecoder( "utf-8", { fatal: true } ).decode(
				bytes.subarray( 20, 20 + length ),
			)
				.trim();
			let offset = 20 + length;

			while ( offset < bytes.length ) {
				if ( bytes.length - offset < 8 ) {
					return {
						Error: "That GLB file is invalid.",
					};
				}
				const chunkLength = view.getUint32( offset, true );

				if ( chunkLength % 4 !== 0 || chunkLength > bytes.length
					- offset
					- 8 ) {
					return { Error: "That GLB file is invalid." };
				}
				offset += 8 + chunkLength;
			}
		} else {
			json = new TextDecoder( "utf-8", { fatal: true } ).decode( bytes );
		}
		const document = JSON.parse( json ) as {
			asset?: { version?: unknown };
			buffers?: unknown;
			images?: unknown;
		};

		if ( document?.asset?.version !== "2.0" ) {
			return {
				Error: "That file is not glTF 2.0.",
			};
		}
		const dependencies = new Set<string>();

		for ( const items of [document.buffers, document.images] ) {
			if ( items === undefined ) {
				continue;
			}
			if ( !Array.isArray( items ) ) {
				return {
					Error: "That glTF file is invalid.",
				};
			}
			for ( const item of items ) {
				if ( !item
					|| typeof item !== "object"
					|| Array.isArray( item ) ) {
					return {
						Error: "That glTF file is invalid.",
					};
				}
				const uri = ( item as { uri?: unknown } ).uri;

				if ( uri === undefined ) {
					continue;
				}
				if ( typeof uri !== "string" ) {
					return {
						Error: "That glTF file is invalid.",
					};
				}
				if ( uri.startsWith( "data:" ) ) {
					continue;
				}
				const path = decodeURIComponent( uri );

				if ( !path
					|| /[\\:%?#\x00-\x1f]/.test( path )
					|| path.split( "/" )
						.some(
							( part ) => !part || part === "." || part === "..",
						) ) {
					return { Error: "A model resource path is not supported." };
				}
				dependencies.add( path );
			}
		}
		return { Dependencies: [...dependencies] };
	} catch {
		return { Error: "That glTF file is invalid." };
	}
}

/** Single-file import remains limited to assets with embedded resources. */
export function ValidateModelImport( name: string, bytes: Uint8Array ): string
	| null {
	const result = InspectModelImport( name, bytes );

	if ( "Error" in result ) {
		return result.Error;
	}
	return result.Dependencies.length
		? "Import a self-contained glTF or GLB file."
		: null;
}
