import assert from "node:assert/strict";
import { test } from "node:test";
import { CSLineBreaker, LineBreaker } from "../Source/Breaks.js";

test( "LineBreaker remains the same constructor as CSLineBreaker", () => {
	assert.strictEqual( LineBreaker, CSLineBreaker );
	assert.equal( CSLineBreaker.name, "CSLineBreaker" );
} );
