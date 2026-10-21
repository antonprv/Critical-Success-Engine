// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// WebGL1 has no uniform blocks. A block three.js lays out for WebGL2 becomes
// an array of vec4 in the GLSL ES 1.00 shader - the block's own bytes, as
// three.js packs them (16-byte chunks) - and the WebGL1 context uploads the
// block's buffer to that array before a draw. A line in the shader tells the
// context the array's name, its length and which of its floats hold integers
// (three.js writes those as integer bits, the shader reads them as floats).

/** What a shader says about one of its blocks. */
export interface UboLayout {
	Name: string;
	/** The array's length, in vec4. */
	Vec4s: number;
	/** The floats that hold an int, then a uint (their index in the block). */
	Ints: number[];
	Uints: number[];
}

/** The vec4 array a block becomes. */
export function UboArrayName( block: string ): string {
	return `cse_ubo_${ block }`;
}

const Marker = /^\/\/ cse-ubo (\w+) (\d+) ([\d,]+|-) ([\d,]+|-)$/gmu;

function List( numbers: number[] ): string {
	return numbers.length > 0 ? numbers.join( "," ) : "-";
}

function Numbers( list: string ): number[] {
	return list === "-" ? [] : list.split( "," ).map( Number );
}

/** The shader line that describes a block. */
export function UboMarker( layout: UboLayout ): string {
	const { Name, Vec4s, Ints, Uints } = layout;

	return "// "
		+ `cse-ubo ${ Name } ${ Vec4s } ${ List( Ints ) } ${ List( Uints ) }`;
}

/** The blocks a shader describes. */
export function UboLayouts( source: string ): UboLayout[] {
	return [ ...source.matchAll( Marker ) ].map( ( match ) => ( {
		Name: match[1]!,
		Vec4s: Number( match[2] ),
		Ints: Numbers( match[3]! ),
		Uints: Numbers( match[4]! ),
	} ) );
}
