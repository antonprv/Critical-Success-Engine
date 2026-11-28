import { expect, it } from "vitest";
import { AgentFacts } from "@cse/ai-facts";

it( "captures independent snapshots and preserves false", () => {
	const first = new AgentFacts();
	const second = new AgentFacts();
	first.Set( "doorOpen", false );
	second.Set( "doorOpen", true );
	const before = first.Snapshot();

	expect( first.Delete( "doorOpen" ) ).toBe( true );
	expect( first.Snapshot().Get( "doorOpen" ) ).toBeUndefined();
	expect( before.Get( "doorOpen" ) ).toBe( false );
	expect( second.Snapshot().Get( "doorOpen" ) ).toBe( true );
} );

it( "preserves the legacy actor fact constructor", async () => {
	const api = await import( "@cse/ai-facts" );
	expect( api.AgentFacts ).toBe( api.CSAgentFacts );
} );
