/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	MissingModule,
	MissingModuleMessage,
} from "../Source/Engine/Modules/MissingModule";

describe( "a module the build hasn't", () => {
	it( "does what the engine asks of it, and names itself to a script", async () => {
		const audio = MissingModule<{ Tick(): number; Play( id: string ): void; }>(
			"Audio",
			{ Tick: () => 0 },
		);

		expect( audio.Tick() ).toBe( 0 );
		expect( () => audio.Play( "boom" ) ).toThrow( MissingModuleMessage( "Audio", "Play" ) );
		expect( MissingModuleMessage( "Audio", "Play" ) ).toBe(
			"Play is part of the engine's Audio module, which this project's build has not: add it to a module's "
				+ "rules file (<Module>.Build.ts: PrivateDependencies: [ \"Audio\" ], or \"Engine\" for every module)",
		);
		// not a promise to wait for; nothing to show when inspected
		await expect( Promise.resolve( audio ) ).resolves.toBe( audio );
		expect( ( audio as unknown as Record<symbol, unknown> )[Symbol.toPrimitive] ).toBeUndefined();
	} );
} );
