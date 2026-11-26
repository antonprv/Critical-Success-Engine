import { Decode, Encode } from
	"../../../../Modules/Common/DataStream/Source/MessagePack.ts";
import {
	ReadMapDocument, ValidateMapDocument, type FMapDocument,
} from "./MapDocument.ts";

/** Compiles the editable entity document into the file used by game builds. */
export function CompileMapDocument( text: string ): Uint8Array {
	return Encode( ReadMapDocument( text ) );
}

/** Reads a compiled entity map and validates it before it reaches the ECS. */
export function ReadCompiledMapDocument( bytes: Uint8Array ): FMapDocument {
	return ValidateMapDocument( Decode( bytes ) );
}
