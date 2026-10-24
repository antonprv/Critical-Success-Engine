// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Cross, MessagePackReader, MessagePackWriter } from "@cse/datastream";
import {
	Contract, CSharpBindings, InjectWith, type Container,
} from "@cse/di";

// TypeScript and C# calling each other through contracts (declared once, in
// .contract files; the generated code registers each one here). A call is a
// MessagePack array [contract, entity, method, args] answered with [true,
// value] or [false, error]; both runtimes share one thread, so it is a plain
// synchronous call in either direction. A method of numbers and booleans
// alone goes the fast way instead: its arguments and result as doubles in
// memory both runtimes share, no MessagePack at all (FastTransport).

/**
 * A fast call of a contract on one target: the method, how many arguments,
 * the arguments (numbers; booleans as 0 or 1); its result as a double.
 */
export interface FastCall {
	Call(
		method: number, count: number,
		a0?: number, a1?: number, a2?: number, a3?: number, a4?: number,
		a5?: number, a6?: number, a7?: number, a8?: number, a9?: number,
		a10?: number, a11?: number,
	): number;
}

/** How a contract's calls cross (written by the contract compiler). */
export interface ContractBridge<T> {
	/**
	 * An object implementing the contract by calling the other side: the
	 * fast way when there is one (`fast`) for methods of numbers alone.
	 */
	Proxy(
		call: ( method: number, args: unknown[] ) => unknown,
		fast: FastCall | null,
	): T;
	/**
	 * Runs a call from the other side on an implementation; the wire result.
	 */
	Dispatch( target: T, method: number, args: unknown[] ): unknown;
	/**
	 * Runs a fast call from the other side: its arguments at `at` of
	 * `numbers`; the result as a number (undefined: no fast method).
	 */
	DispatchFast?(
		target: T,
		method: number,
		numbers: Float64Array,
		at: number,
	): number | undefined;
}

interface Registered {
	Contract: Contract<unknown>;
	Bridge: ContractBridge<unknown>;
	Id: number;
}

const Contracts = new Map<string, Registered>();

const ContractsById = new Map<number, Registered>();

/**
 * A contract's number in a fast call: FNV-1a over its name's UTF-16 units,
 * the same in C# (Contracts.IdOf).
 */
export function ContractId( name: string ): number {
	let hash = 2166136261;

	for ( let i = 0; i < name.length; i++ ) {
		hash = Math.imul( hash ^ name.charCodeAt( i ), 16777619 ) >>> 0;
	}
	return hash | 0;
}

/** Makes a contract callable across (the generated .contract.ts calls it). */
export function RegisterContract<T>(
	contract: Contract<T>,
	bridge: ContractBridge<T>,
): void {
	const id = ContractId( contract.Name );
	const same = ContractsById.get( id );

	if ( same && same.Contract.Name !== contract.Name ) {
		throw new Error(
			`The contracts ${ same.Contract.Name } and ${ contract.Name } have `
				+ "the same id: rename one",
		);
	}
	const registered: Registered = {
		Contract: contract as Contract<unknown>,
		Bridge: bridge as ContractBridge<unknown>,
		Id: id,
	};

	Contracts.set( contract.Name, registered );
	ContractsById.set( id, registered );
}

/**
 * Fast calls between the runtimes: doubles in memory both share, a slot of
 * `Length` numbers per depth of nesting each way (incoming - TypeScript
 * calling C# - first, then outgoing). A slot holds [contract, entity, method,
 * count, arguments...]; the answer goes where the contract was.
 */
export interface FastTransport {
	/** The numbers, viewed anew each time (the memory may have grown). */
	View(): Float64Array;
	readonly Length: number;
	readonly Depths: number;
	/** Calls C# with the incoming slot of `depth`: 1, or 0 (then TakeError). */
	Call( depth: number ): number;
	TakeError(): string;
}

/** A registered contract by its name ("Game.IRound"). */
export function FindContract( name: string ): Contract<unknown> | null {
	return Contracts.get( name )?.Contract ?? null;
}

function Registration( name: string ): Registered {
	const found = Contracts.get( name );

	if ( !found ) {
		throw new Error(
			`${ name } is not a contract both languages know: declare it in a `
				+ ".contract file (and import its generated .contract.ts)",
		);
	}
	return found;
}

/**
 * What implements a contract on the TypeScript side when C# asks: on an entity
 * (a component of it; -1 for none), else the game's container.
 */
export type ContractResolver = (
	contract: Contract<unknown>,
	entity: number,
) => object | null;

/** No entity: the game's container on the other side. */
export const NoEntity = -1;

export class ScriptBridge {
	/** Set by the engine: what answers C#'s calls. */
	public Resolver: ContractResolver = () => null;

	/**
	 * Set by the engine: runs before a fast call goes into C# (the commands
	 * queued this frame first, as the MessagePack way's caller does).
	 */
	public BeforeCall: () => void = () => undefined;

	private _fastDepth = 0;

	private _error = "";

	public constructor(
		private readonly _callCSharp: ( request: Uint8Array ) => Uint8Array,
		private readonly _fast: FastTransport | null = null,
	) {
	}

	/**
	 * The C# implementation of a contract, as an object to call: a C#
	 * component of the entity implementing it, else what the game's C#
	 * container binds to it. It is looked up on every call.
	 */
	public CSharp<T>( contract: Contract<T>, entity: number = NoEntity ): T {
		const { Bridge, Id } = Registration( contract.Name );
		const fast = this._fast;
		const call: FastCall | null = fast && {
			Call: ( method, count, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10,
				a11 ) => {
				this.BeforeCall();
				const depth = this._fastDepth;

				if ( depth >= fast.Depths ) {
					throw new Error(
						`C# ${ contract.Name }: calls nested deeper than `
							+ `${ fast.Depths }`,
					);
				}
				const at = depth * fast.Length;
				const numbers = fast.View();

				numbers[at] = Id;
				numbers[at + 1] = entity;
				numbers[at + 2] = method;
				numbers[at + 3] = count;
				// every place (unused ones as 0): no array per call
				numbers[at + 4] = a0 ?? 0;
				numbers[at + 5] = a1 ?? 0;
				numbers[at + 6] = a2 ?? 0;
				numbers[at + 7] = a3 ?? 0;
				numbers[at + 8] = a4 ?? 0;
				numbers[at + 9] = a5 ?? 0;
				numbers[at + 10] = a6 ?? 0;
				numbers[at + 11] = a7 ?? 0;
				numbers[at + 12] = a8 ?? 0;
				numbers[at + 13] = a9 ?? 0;
				numbers[at + 14] = a10 ?? 0;
				numbers[at + 15] = a11 ?? 0;
				this._fastDepth++;
				let status: number;

				try {
					status = fast.Call( depth );
				} finally {
					this._fastDepth--;
				}
				Cross( ( 5 + count ) * 8 );
				if ( status === 0 ) {
					throw new Error(
						`C# ${ contract.Name }: ${ fast.TakeError() }`,
					);
				}
				return fast.View()[at]!;
			},
		};

		return Bridge.Proxy( ( method, args ) => {
			// a writer per depth: C# may call back into TypeScript, which may
			// call C# again, before this request has gone
			const writer = this.Writer( this._requests, this._calling );
			writer.WriteArrayHeader( 4 );
			writer.WriteString( contract.Name );
			writer.WriteNumber( entity );
			writer.WriteNumber( method );
			writer.Write( args );
			this._calling++;
			let response: Uint8Array;

			try {
				response = this._callCSharp( writer.Bytes );
			} finally {
				this._calling--;
			}
			Cross( writer.Bytes.length + response.length );
			// [ok, value]; whatever follows it is not ours (a reused buffer)
			const reader = new MessagePackReader( response );
			reader.ReadArrayHeader();
			const ok = reader.Read() as boolean;
			const value = reader.Read();

			if ( !ok ) {
				throw new Error(
					`C# ${ contract.Name }: ${ String( value ) }`,
				);
			}
			return value;
		}, call ) as T;
	}

	/**
	 * Runs a fast call from C# (its numbers in the outgoing slot of `depth`);
	 * the result goes where the contract was. 1, or 0 when it failed (then
	 * TakeError).
	 */
	public ServeFast( depth: number ): number {
		const fast = this._fast!;
		const at = ( fast.Depths + depth ) * fast.Length;
		const numbers = fast.View();

		try {
			const id = numbers[at]!;
			const registered = ContractsById.get( id );

			if ( !registered ) {
				throw new Error(
					`TypeScript doesn't know the contract ${ id } (is its `
						+ ".contract.ts imported?)",
				);
			}
			const { Contract: contract, Bridge } = registered;
			const target = this.Target( contract, numbers[at + 1]! );
			const result = Bridge.DispatchFast?.(
				target,
				numbers[at + 2]!,
				numbers,
				at + 4,
			);

			if ( result === undefined ) {
				throw new Error(
					`${ contract.Name } method ${ numbers[at + 2] } takes no `
						+ "fast call",
				);
			}
			// the memory may have grown in the call
			fast.View()[at] = result;
			Cross( ( 5 + numbers[at + 3]! ) * 8 );
			return 1;
		} catch ( error ) {
			this._error = ( error as Error ).message;
			return 0;
		}
	}

	/** Why the last fast call from C# failed (after ServeFast said 0). */
	public TakeError(): string {
		const error = this._error;

		this._error = "";
		return error;
	}

	/** Writers kept for requests and answers, one per depth of nesting. */
	private readonly _requests: MessagePackWriter[] = [];

	private readonly _answers: MessagePackWriter[] = [];

	private _calling = 0;

	private _serving = 0;

	private Writer(
		pool: MessagePackWriter[],
		depth: number,
	): MessagePackWriter {
		const writer = pool[depth] ??= new MessagePackWriter();
		writer.Reset();
		return writer;
	}

	/** Runs a call from C# (a MessagePack request) and answers it. */
	public Serve( request: Uint8Array ): Uint8Array {
		this._serving++;
		let answer: Uint8Array;

		try {
			answer = this.Answer( true, this.Run( request ) );
		} catch ( error ) {
			answer = this.Answer( false, ( error as Error ).message );
		} finally {
			this._serving--;
		}
		Cross( request.length + answer.length );
		return answer;
	}

	/** [ok, value] in this depth's writer (the caller copies it at once). */
	private Answer( ok: boolean, value: unknown ): Uint8Array {
		const writer = this.Writer( this._answers, this._serving - 1 );
		writer.WriteArrayHeader( 2 );
		writer.WriteBoolean( ok );
		writer.Write( value );
		return writer.Bytes;
	}

	private Run( request: Uint8Array ): unknown {
		const [name, entity, method, args] = new MessagePackReader(
			request,
		).Read() as [string, number, number, unknown[]];
		const { Contract: contract, Bridge } = Registration( name );

		return Bridge.Dispatch(
			this.Target( contract, entity ),
			method,
			args,
		);
	}

	/** What implements `contract` on `entity` (or the game's), else throws. */
	private Target( contract: Contract<unknown>, entity: number ): object {
		const target = this.Resolver( contract, entity );

		if ( !target ) {
			const on = entity === NoEntity ? "" : ` on entity ${ entity }`;

			throw new Error(
				`nothing in TypeScript implements ${ contract.Name }${ on } (a `
					+ "component with @Implements, or a binding in an "
					+ "installer)",
			);
		}
		return target;
	}
}

/** Helpers of the generated code (how values cross). */
export const Wire = {
	/** `convert` applied unless the value is null (or undefined). */
	Maybe<T, R>( value: T | null | undefined, convert: ( value: T ) => R ): R
		| null {
		return value === null || value === undefined ? null : convert( value );
	},
	/** A vec3 as it crosses: [x, y, z]. */
	Vec3( value: { X: number; Y: number; Z: number; } ): number[] {
		return [value.X, value.Y, value.Z];
	},
	/** A quat as it crosses: [x, y, z, w]. */
	Quat( value: { X: number; Y: number; Z: number; W: number; } ): number[] {
		return [value.X, value.Y, value.Z, value.W];
	},
};

/** The bridge of the game's C# scripts, for DI. */
export const IScriptBridge = Contract<ScriptBridge>(
	"IScriptBridge",
	"it is the engine's CSharpScripting module's, which this project's build "
		+ "has not: add it to a module's rules file (<Module>.Build.ts: "
		+ "PrivateDependencies: [ \"CSharpScripting\" ], or \"Engine\")",
);

// Bindings to C# (`builder.Bind( IScore ).FromCSharp()`) go through the bridge.
CSharpBindings.Resolve = ( container, contract ) => container.Resolve(
	IScriptBridge,
).CSharp( contract );

/** The entity an object is on (a component's), or none. */
function EntityOf( target: object ): number {
	return ( target as { Entity?: { Id: number; }; } ).Entity?.Id ?? NoEntity;
}

/**
 * Fills a field with the C# implementation of a contract: a C# component of
 * the same entity implementing it, else what the game's C# container binds.
 *
 *     @FromCSharp( IStreaks ) private readonly _streaks!: IStreaks;
 *
 * Without the C# scripts (none, or they failed to load) the field is still
 * filled - the component runs - and each call says why it can't be made.
 */
export function FromCSharp<T>( contract: Contract<T> ) {
	return InjectWith(
		contract,
		( container: Container, target: object ): T => {
			let bridge: ScriptBridge;

			try {
				bridge = container.Resolve( IScriptBridge );
			} catch ( error ) {
				return Unavailable( contract, error as Error );
			}
			return bridge.CSharp( contract, EntityOf( target ) );
		},
	);
}

/** A contract whose every method throws: the other side isn't there. */
function Unavailable<T>( contract: Contract<T>, cause: Error ): T {
	return new Proxy( {}, {
		// symbols and "then" (an await) find nothing
		get: ( _target, key ) => (
			typeof key === "symbol" || key === "then"
				? undefined
				: () => {
					throw new Error(
						`${ contract.Name }.${ key }: ${ cause.message }`,
					);
				}
		),
	} ) as T;
}

const Implemented = new WeakMap<object, Contract<unknown>[]>();

/**
 * Marks a TypeScript class (a component) as the implementation of contracts
 * C# can reach on its entity (`[FromTypeScript]` there). The compiler checks
 * that the class implements them.
 *
 *     @Implements( IRound )
 *     export class GameRules extends Component implements IRound { ... }
 */
export function Implements<T>( ...contracts: Contract<T>[] ) {
	return ( type: abstract new ( ...args: never[] ) => T ): void => {
		Implemented.set( type, [
			...( Implemented.get( type ) ?? [] ),
			...contracts as Contract<unknown>[],
		] );
	};
}

/** Whether an object's class (or a base class) is marked to implement it. */
export function ImplementsContract(
	target: object,
	contract: Contract<unknown>,
): boolean {
	// asked on every call from C#: the answer is kept per class
	const type = target.constructor as object | undefined;
	const known = type ? Answers.get( type )
		?? new Map<Contract<unknown>, boolean>() : null;
	const cached = known?.get( contract );

	if ( cached !== undefined ) {
		return cached;
	}
	const answer = Walk( target, contract );

	if ( type && known ) {
		known.set( contract, answer );
		Answers.set( type, known );
	}
	return answer;
}

const Answers = new WeakMap<object, Map<Contract<unknown>, boolean>>();

function Walk( target: object, contract: Contract<unknown> ): boolean {
	for ( let type = target.constructor as object | null; type
		&& type !== Function.prototype; type = Object.getPrototypeOf(
			type,
		) as object | null ) {
		if ( Implemented.get( type )?.includes( contract ) ) {
			return true;
		}
	}
	return false;
}
