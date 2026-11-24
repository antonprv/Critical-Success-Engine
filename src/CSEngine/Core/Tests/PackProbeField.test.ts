import { DataUtils, HalfFloatType, NearestFilter } from "three/webgpu";
import { expect, it } from "vitest";
import { PackProbeField } from "../../Modules/Engine/CSRender/Source/PackProbeField.ts";

it( "packs signed coefficients and validity across slices", () => {
	const probe = Float64Array.from( { length: 12 }, ( _, i ) => i - 2 );
	const field = { size: [1, 1, 2], band: 1, probes: [undefined, probe] } as const;
	const texture = PackProbeField( field, 4 );
	try {
		expect( texture.image ).toMatchObject( { width: 4, height: 2 } );
		expect( texture.type ).toBe( HalfFloatType );
		expect( texture.minFilter ).toBe( NearestFilter );
		const data = Array.from( texture.image.data, DataUtils.fromHalfFloat );
		expect( data.slice( 0, 16 ) ).toEqual( Array( 16 ).fill( 0 ) );
		expect( data.slice( 16 ) ).toEqual( [-2, -1, 0, 1, 1, 2, 3, 1, 4, 5, 6, 1, 7, 8, 9, 1] );
		expect( () => PackProbeField( field, 3 ) ).toThrow( RangeError );
	} finally {
		texture.dispose();
	}
} );
