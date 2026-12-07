// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import {
	EScriptLogLevel, ReadResults, WriteResults,
} from "../Source/Index.ts";

it( "keeps the legacy and v1 result prefixes readable with a v2 tail", () => {
	const logs: [EScriptLogLevel, string][] = [
		[EScriptLogLevel.Warning, "categorized"],
		[EScriptLogLevel.Info, "legacy"],
		[EScriptLogLevel.Error, "invalid source"],
	];
	const errors: [number, string][] = [[7, "failure"]];
	const caller = { SourceFile: "Player.cs", SourceLine: 14 };
	const stack = { Stack: "at Player.Update()" };
	const areas = WriteResults( {
		Logs: logs,
		Errors: errors,
		LogMetadata: [
			{ ...caller, Category: "Gameplay" },
			{},
			{ SourceFile: "Invalid.cs", SourceLine: 1.5 },
		],
		ErrorMetadata: [stack],
	} );

	const legacy = ReadResults( areas );
	expect( legacy.Logs ).toEqual( logs );
	expect( legacy.Errors ).toEqual( errors );
	expect( legacy ).not.toHaveProperty( "LogMetadata" );
	expect( legacy ).not.toHaveProperty( "ErrorMetadata" );

	const v1 = ReadResults( areas, 1 );
	expect( v1 ).toEqual( {
		...legacy, LogMetadata: [caller, {}, {}], ErrorMetadata: [stack],
	} );
	expect( ReadResults( areas, 2 ) ).toEqual( {
		...v1, LogMetadata: [{ ...caller, Category: "Gameplay" }, {}, {}],
	} );

	const next = WriteResults( { Logs: logs.slice( 0, 1 ) }, areas );
	expect( ReadResults( next, 2 ).LogMetadata ).toEqual( [{}] );
} );
