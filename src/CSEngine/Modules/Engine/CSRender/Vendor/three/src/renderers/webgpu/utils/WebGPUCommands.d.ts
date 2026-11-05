export interface CommandDevice<T> {
	readonly queue: { submit( commands: T[] ): void; };
}

/** Counts commands accepted into explicit batches and successful submits. */
export interface CommandBatchStats {
	readonly Commands: number;
	readonly Submissions: number;
	readonly MaxPending: number;
	readonly SubmitMs: number;
	readonly Pending: number;
	readonly Depth: number;
}

export function beginBatch<T>( device: CommandDevice<T> ): void;
export function endBatch<T>( device: CommandDevice<T> ): void;
export function flush<T>( device: CommandDevice<T> ): void;
export function submit<T>( device: CommandDevice<T>, command: T ): void;
export function batchStats<T>( device: CommandDevice<T> ): CommandBatchStats | null;
