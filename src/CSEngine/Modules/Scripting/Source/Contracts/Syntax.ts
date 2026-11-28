// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The contract language: what TypeScript and C# agree on, written once. A
// .contract file declares contracts (interfaces either language implements
// and either language calls), the structs and enums they pass:
//
//     namespace Game;
//
//     /// What the round knows.
//     contract IRound {
//         CoinsLeft(): int;
//         Hit( hit: Hit ): bool;
//     }
//
//     struct Hit { Damage: float; At: vec3; Tags: string[]; By: string?; }
//     enum Team { Red, Blue = 5 }
//
// Compile.ts turns a project's files into TypeScript and C#.

/** The built-in types and what they are in both languages. */
export const Primitives = [
	"bool", "int", "float", "double", "string", "bytes", "vec3", "quat",
] as const;

export type FContractPrimitive = typeof Primitives[number];

export type FContractTypeRef =
	| { Kind: "primitive"; Name: FContractPrimitive; Nullable: boolean; }
	| { Kind: "named"; Name: string; Nullable: boolean; }
	| { Kind: "array"; Element: FContractTypeRef; Nullable: boolean; };

/** Where something is in its file (1-based). */
export interface FContractPosition {
	Line: number;
	Column: number;
}

export interface FContractField extends FContractPosition {
	Name: string;
	Type: FContractTypeRef;
	Doc: string;
}

export interface FContractMethod extends FContractPosition {
	Name: string;
	Params: FContractField[];
	/** null: void. */
	Returns: FContractTypeRef | null;
	Doc: string;
}

export interface FContractEnumMember extends FContractPosition {
	Name: string;
	Value: number;
	Doc: string;
}

export type FContractDeclaration =
	| { Kind: "contract"; Name: string; Methods: FContractMethod[];
		Doc: string; }
		& FContractPosition
	| { Kind: "struct"; Name: string; Fields: FContractField[]; Doc: string; }
		& FContractPosition
	| { Kind: "enum"; Name: string; Members: FContractEnumMember[];
		Doc: string; }
		& FContractPosition;

export interface FContractFile {
	/** The file's path (relative to the project, with forward slashes). */
	Path: string;
	/** "" for none. */
	Namespace: string;
	Declarations: FContractDeclaration[];
}

/** A problem in a file, with where it is. */
export interface FContractDiagnostic extends FContractPosition {
	Path: string;
	Message: string;
}

/** The types a fast call carries as doubles (Bridge.ts, ScriptBridge.cs). */
export const FastTypes = new Set<FContractPrimitive>(
	[ "bool", "int", "float", "double" ],
);

/** The arguments a fast call takes at most (SharedSlots.FastArguments). */
export const FastArguments = 12;

/**
 * Whether a method goes the fast way: its parameters and result (or void)
 * numbers and booleans alone, not nullable, at most FastArguments of them -
 * then a call is doubles in place, no MessagePack.
 */
export function IsFast( method: FContractMethod ): boolean {
	const fast = (
		type: FContractTypeRef,
	): boolean => type.Kind === "primitive"
		&& !type.Nullable
		&& FastTypes.has( type.Name );

	return method.Params.length <= FastArguments
		&& method.Params.every( ( p ) => fast( p.Type ) )
		&& ( method.Returns === null || fast( method.Returns ) );
}

/** "Game.IRound": what both languages call a declaration at run time. */
export function QualifiedName( file: FContractFile, name: string ): string {
	return file.Namespace === "" ? name : `${ file.Namespace }.${ name }`;
}

/** @deprecated Use FContractDiagnostic. */
export type { FContractDiagnostic as Diagnostic };

/** @deprecated Use FContractPrimitive. */
export type { FContractPrimitive as Primitive };

/** @deprecated Use FContractTypeRef. */
export type { FContractTypeRef as TypeRef };

/** @deprecated Use FContractPosition. */
export type { FContractPosition as Position };

/** @deprecated Use FContractField. */
export type { FContractField as Field };

/** @deprecated Use FContractMethod. */
export type { FContractMethod as Method };

/** @deprecated Use FContractEnumMember. */
export type { FContractEnumMember as EnumMember };

/** @deprecated Use FContractDeclaration. */
export type { FContractDeclaration as Declaration };

/** @deprecated Use FContractFile. */
export type { FContractFile as ContractFile };
