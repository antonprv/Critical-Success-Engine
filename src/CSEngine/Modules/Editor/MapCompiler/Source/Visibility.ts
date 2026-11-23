/** Conservative PVS for authored bidirectional visibility portals. */
export function CompileVisibility(
	sectors: unknown, portals: unknown,
): string[][] {
	const neighbours = new Map<string, string[]>();
	if ( !Array.isArray( sectors ) || !Array.isArray( portals ) ) {
		throw new TypeError( "Visibility requires sectors and portals arrays" );
	}
	for ( const sector of sectors ) {
		if ( typeof sector !== "string" || !sector.trim()
			|| neighbours.has( sector ) ) {
			throw new TypeError( `Invalid or duplicate sector "${ String( sector ) }"` );
		}
		neighbours.set( sector, [] );
	}
	for ( const portal of portals ) {
		if ( !Array.isArray( portal ) || portal.length !== 2
			|| !neighbours.has( portal[0] ) || !neighbours.has( portal[1] )
			|| portal[0] === portal[1] ) {
			throw new TypeError( "Visibility portal requires two distinct known sectors" );
		}
		neighbours.get( portal[0] )!.push( portal[1] );
		neighbours.get( portal[1] )!.push( portal[0] );
	}
	const components: string[][] = [];
	const assigned = new Set<string>();
	for ( const sector of neighbours.keys() ) {
		if ( assigned.has( sector ) ) {
			continue;
		}
		const visible = new Set( [sector] );
		for ( const id of visible ) {
			for ( const next of neighbours.get( id )! ) {
				visible.add( next );
			}
		}
		const sorted = [...visible].sort();
		components.push( sorted );
		for ( const id of sorted ) {
			assigned.add( id );
		}
	}
	return components.sort( ( a, b ) => Number( a[0]! > b[0]! ) - Number( a[0]! < b[0]! ) );
}
