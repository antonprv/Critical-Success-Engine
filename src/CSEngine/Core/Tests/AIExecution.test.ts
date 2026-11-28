import { AgentFacts } from "@cse/ai-facts";
import { ActionRegistry } from "@cse/ai-execution";
import { expect, it, vi } from "vitest";

it( "dispatches script actions with actor facts and revision", async () => {
	const facts = new AgentFacts();
	facts.Set( "ready", true );
	const registry = new ActionRegistry();
	const provider = vi.fn( async () => {
	} );
	const controller = new AbortController();
	const context = {
		ActorId: "npc", GoalRevision: 2, Facts: facts.Snapshot(),
		Signal: controller.signal,
	};

	registry.Register( "open", provider );
	expect( () => registry.Register( "open", provider ) ).toThrow( "duplicate" );
	await expect( registry.Execute( "missing", context ) ).rejects
		.toThrow( "Unknown action" );
	await registry.Execute( "open", context );
	expect( provider ).toHaveBeenCalledExactlyOnceWith( context );
	controller.abort();
	await expect( registry.Execute( "open", context ) ).rejects
		.toHaveProperty( "name", "AbortError" );
	expect( provider ).toHaveBeenCalledTimes( 1 );
} );

it( "preserves the legacy action registry constructor", async () => {
	const api = await import( "@cse/ai-execution" );
	expect( api.ActionRegistry ).toBe( api.CSActionRegistry );
} );
