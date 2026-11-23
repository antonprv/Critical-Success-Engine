import { LevelTransitions } from "@cse/level-transitions";
import { expect, it, vi } from "vitest";

const link = {
	Id: "next", From: { LocationId: "hall", AnchorId: "exit" },
	To: { LocationId: "yard", AnchorId: "entry" },
};

it( "prepares the destination before committing and rejects overlap", async () => {
	const transitions = new LevelTransitions( [link] );
	const prepared = { Commit: vi.fn(), Cancel: vi.fn() };
	const gate = Promise.withResolvers<typeof prepared>();
	const prepare = vi.fn( () => gate.promise );
	const signal = new AbortController().signal;
	const traversal = transitions.Traverse( "actor", "next", prepare, signal );
	expect( prepare ).toHaveBeenCalledWith( "actor", link, signal );
	expect( prepared.Commit ).not.toHaveBeenCalled();
	await expect( transitions.Traverse( "actor", "next", prepare, signal ) )
		.rejects.toThrow( "pending transition" );
	gate.resolve( prepared );
	await traversal;
	expect( prepared.Commit ).toHaveBeenCalledTimes( 1 );
	expect( prepared.Cancel ).not.toHaveBeenCalled();
} );

it( "releases a late preparation when cancellation precedes commit", async () => {
	const transitions = new LevelTransitions( [link] );
	const prepared = { Commit: vi.fn(), Cancel: vi.fn() };
	const controller = new AbortController();
	const traversal = transitions.Traverse(
		"actor", "next", () => prepared, controller.signal,
	);
	controller.abort();
	await expect( traversal ).rejects.toHaveProperty( "name", "AbortError" );
	expect( prepared.Cancel ).toHaveBeenCalledTimes( 1 );
	expect( prepared.Commit ).not.toHaveBeenCalled();
	await transitions.Traverse(
		"actor", "next", () => prepared, new AbortController().signal,
	);
	expect( prepared.Commit ).toHaveBeenCalledTimes( 1 );
} );
