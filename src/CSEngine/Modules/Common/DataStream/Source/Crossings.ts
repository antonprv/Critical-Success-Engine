// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * What crossed this thread's boundaries so far: batches of a connected
 * stream (each way), calls between TypeScript and C# (each way) and the
 * C# hooks' command runs - how many, and their bytes. A frame's share is
 * the difference between two reads (the engine samples it for the perf
 * stand; a game can show it on its HUD).
 */
export const Crossings = { Count: 0, Bytes: 0 };

/** One crossing of `bytes` bytes. */
export function Cross( bytes: number ): void {
	Crossings.Count++;
	Crossings.Bytes += bytes;
}
