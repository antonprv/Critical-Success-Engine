// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { gunzipSync } from "node:zlib";

/**
 * .NET's browser builds ship assemblies as Webcil (dotnet/runtime, docs/design/mono/webcil.md): the PE file's sections
 * behind a header of its own ("WbIL"), wrapped in a WebAssembly module's data segment and usually gzipped. Reverse
 * engineering tools read PE files - REA's managed inspector among them - so the check turns one back into a PE with
 * the same sections, CLI header and metadata: whatever IL the build left is then as readable as in a .dll.
 */

const WasmMagic = 0x6d736100;
const Magic = "WbIL";

/** A LEB128 number at `at`; and where the next field starts. */
function Leb( bytes: Uint8Array, at: number ): [number, number] {
	let value = 0;
	let shift = 0;
	let position = at;

	for ( ;; ) {
		const byte = bytes[position++]!;

		value += ( byte & 0x7f ) * 2 ** shift;
		shift += 7;
		if ( ( byte & 0x80 ) === 0 ) {
			return [value, position];
		}
	}
}

/** The data segments of a WebAssembly module (active or passive), in order. */
export function WasmDataSegments( bytes: Uint8Array ): Uint8Array[] {
	const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );

	if ( bytes.length < 8 || view.getUint32( 0, true ) !== WasmMagic ) {
		throw new Error( "not a WebAssembly module" );
	}
	const segments: Uint8Array[] = [];
	let at = 8;

	while ( at < bytes.length ) {
		const id = bytes[at]!;
		const [size, body] = Leb( bytes, at + 1 );

		if ( id === 11 ) {
			let [count, position] = Leb( bytes, body );

			for ( ; count > 0; count-- ) {
				const [flags, next] = Leb( bytes, position );

				position = next;
				if ( flags === 2 ) {
					position = Leb( bytes, position )[1]; // the memory index
				}
				if ( flags !== 1 ) {
					// the offset: a constant expression up to `end` (0x0b)
					while ( bytes[position++] !== 0x0b ) {
						// (skipped)
					}
				}
				const [length, start] = Leb( bytes, position );

				segments.push( bytes.subarray( start, start + length ) );
				position = start + length;
			}
		}
		at = body + size;
	}
	return segments;
}

/** A Webcil payload: from a gzipped or plain wrapper module, or itself. */
export function WebcilPayload( file: Uint8Array ): Uint8Array {
	const bytes = file[0] === 0x1f && file[1] === 0x8b ? new Uint8Array( gunzipSync( file ) ) : file;
	const isWebcil = ( data: Uint8Array ) => String.fromCharCode( ...data.subarray( 0, 4 ) ) === Magic;

	if ( isWebcil( bytes ) ) {
		return bytes;
	}
	const payload = WasmDataSegments( bytes ).find( isWebcil );

	if ( !payload ) {
		throw new Error( "no Webcil payload in the module" );
	}
	return payload;
}

interface FWebcilSection { VirtualSize: number; VirtualAddress: number; RawSize: number; RawPointer: number; }

/** The PE file (a DLL, PE32) a Webcil payload was made from: its sections, CLI header and debug directory. */
export function WebcilToPe( file: Uint8Array ): Uint8Array {
	const webcil = WebcilPayload( file );
	const header = new DataView( webcil.buffer, webcil.byteOffset, webcil.byteLength );
	const count = header.getUint16( 8, true );
	const cli = [header.getUint32( 12, true ), header.getUint32( 16, true )] as const;
	const debug = [header.getUint32( 20, true ), header.getUint32( 24, true )] as const;
	const sections: FWebcilSection[] = [];

	for ( let i = 0; i < count; i++ ) {
		const at = 28 + i * 16;

		sections.push( {
			VirtualSize: header.getUint32( at, true ),
			VirtualAddress: header.getUint32( at + 4, true ),
			RawSize: header.getUint32( at + 8, true ),
			RawPointer: header.getUint32( at + 12, true ),
		} );
	}
	const align = ( value: number ) => Math.ceil( value / 0x200 ) * 0x200;
	const headers = align( 0x80 + 24 + 0xe0 + count * 40 );
	let raw = headers;
	const placed = sections.map( ( section ) => {
		const at = raw;

		raw += align( section.RawSize );
		return at;
	} );
	const pe = new Uint8Array( raw );
	const out = new DataView( pe.buffer );
	const imageSize = sections.reduce( ( end, s ) => Math.max( end, s.VirtualAddress + s.VirtualSize ), 0 );

	// DOS header: "MZ" and where the PE header is
	pe.set( [0x4d, 0x5a] );
	out.setUint32( 0x3c, 0x80, true );
	// "PE\0\0", the COFF header: i386, the sections, a PE32 optional header, an executable DLL
	pe.set( [0x50, 0x45, 0, 0], 0x80 );
	out.setUint16( 0x84, 0x14c, true );
	out.setUint16( 0x86, count, true );
	out.setUint16( 0x94, 0xe0, true );
	out.setUint16( 0x96, 0x2102, true );
	const optional = 0x98;

	out.setUint16( optional, 0x10b, true );
	out.setUint32( optional + 28, 0x10000000, true ); // ImageBase
	out.setUint32( optional + 32, 0x2000, true ); // SectionAlignment
	out.setUint32( optional + 36, 0x200, true ); // FileAlignment
	out.setUint16( optional + 40, 4, true ); // OS version
	out.setUint16( optional + 48, 4, true ); // subsystem version
	out.setUint32( optional + 56, Math.ceil( imageSize / 0x2000 ) * 0x2000, true );
	out.setUint32( optional + 60, headers, true );
	out.setUint16( optional + 68, 3, true ); // console subsystem
	out.setUint32( optional + 92, 16, true ); // the data directories
	out.setUint32( optional + 96 + 6 * 8, debug[0], true );
	out.setUint32( optional + 96 + 6 * 8 + 4, debug[1], true );
	out.setUint32( optional + 96 + 14 * 8, cli[0], true );
	out.setUint32( optional + 96 + 14 * 8 + 4, cli[1], true );
	const table = optional + 0xe0;

	sections.forEach( ( section, i ) => {
		const at = table + i * 40;

		pe.set( [...".text"].map( ( c ) => c.charCodeAt( 0 ) ).concat( [0x30 + i] ), at );
		out.setUint32( at + 8, section.VirtualSize, true );
		out.setUint32( at + 12, section.VirtualAddress, true );
		out.setUint32( at + 16, align( section.RawSize ), true );
		out.setUint32( at + 20, placed[i]!, true );
		out.setUint32( at + 36, 0x60000020, true );
		pe.set( webcil.subarray( section.RawPointer, section.RawPointer + section.RawSize ), placed[i]! );
	} );
	return pe;
}
