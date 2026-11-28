// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Cross } from "@cse/datastream";
import {
	Contract, CSharpBindings, InjectWith, type CSContainer,
} from "@cse/di";
import {
	LocalAreas, CSSlotReader, CSSlotWriter, type FSlotAreas,
} from "@cse/datastream";

// TypeScript and C# calling each other through contracts (declared once, in
// .contract files; the generated code registers each one here). A call is
// written in place into memory both runtimes share (SlotTransport, SlotCodec):
// the contract's number, the entity, the method, the arguments in order; the
// answer goes into the same place. Both runtimes share one thread, so it is a
// plain synchronous call in either direction. A method of numbers and booleans
// alone goes the fast way: its arguments and result as doubles in a slot of
// their own (FastTransport).

/**
 * A fast call of a contract on one target: the method, how many arguments,
 * the arguments (numbers; booleans as 0 or 1); its result as a double.
 */
export interface IScriptFastCall {
	Call(
		method: number, count: number,
		a0?: number, a1?: number, a2?: number, a3?: number, a4?: number,
		a5?: number, a6?: number, a7?: number, a8?: number, a9?: number,
		a10?: number, a11?: number,
	): number;
}

/** How a contract's calls cross (written by the contract compiler). */
export interface IScriptContractBridge<T> {
	/**
	 * An object implementing the contract by calling the other side: the
	 * fast way when there is one (`fast`) for methods of numbers alone.
	 */
	Proxy( call: IScriptSlotCall, fast: IScriptFastCall | null ): T;
	/**
	 * Runs a call from the other side on an implementation: reads its
	 * arguments, writes its result.
	 */
	Dispatch(
		target: T,
		method: number,
		args: CSSlotReader,
		result: CSSlotWriter,
	): void;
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

/** A call of a contract on one target, written in place. */
export interface IScriptSlotCall {
	/** Starts a call: the writer for its arguments. */
	Begin( method: number ): CSSlotWriter;
	/** Sends it: the reader of its result (read it at once). */
	Call(): CSSlotReader;
}

/**
 * The slots both runtimes share: per depth of nesting each way (way 0:
 * TypeScript calling C#, 1: C# calling TypeScript) three typed areas.
 */
export interface IScriptSlotTransport {
	readonly Depths: number;
	/** A slot's areas (views of the shared memory). */
	Areas( way: number, depth: number ): FScriptSharedAreas;
	/**
	 * Calls C# with the incoming slot of `depth`: (the slot's version << 1)
	 * | 1 when it answered, | 0 when it threw (the error's text in the slot).
	 */
	Call( depth: number ): number;
}

/** A slot's areas in shared memory: viewed anew when they moved. */
export interface FScriptSharedAreas extends FSlotAreas {
	/** The other side says the slot's version: views anew if it changed. */
	Sync( version: number ): void;
}

/**
 * Two bridges in one realm back to back (tests, tools): `Caller` is the
 * calling bridge's transport, `Served` the other's - both see the same areas,
 * as the two runtimes share memory. The served bridge runs each call.
 */
export function LinkSlots( served: () => CSScriptBridge, depths = 8 ): {
	Caller: IScriptSlotTransport;
	Served: IScriptSlotTransport;
} {
	const slots = Array.from(
		{ length: depths },
		(): FScriptSharedAreas => Object.assign(
			LocalAreas(),
			{ Sync: () => undefined },
		),
	);
	const areas = (
		_way: number, depth: number,
	): FScriptSharedAreas => slots[depth]!;

	// one transport for both: the served side reads its calls from the same
	// areas (its own calls go through a link of their own)
	const transport: IScriptSlotTransport = {
		Depths: depths,
		Areas: areas,
		Call: ( depth ) => served().ServeSlot( depth, 0 ),
	};

	return { Caller: transport, Served: transport };
}

interface FScriptContractRegistration {
	Contract: Contract<unknown>;
	Bridge: IScriptContractBridge<unknown>;
	Id: number;
}

const Contracts = new Map<string, FScriptContractRegistration>();

const ContractsById = new Map<number, FScriptContractRegistration>();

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
	bridge: IScriptContractBridge<T>,
): void {
	const id = ContractId( contract.Name );
	const same = ContractsById.get( id );

	if ( same && same.Contract.Name !== contract.Name ) {
		throw new Error(
			`The contracts ${ same.Contract.Name } and ${ contract.Name } have `
				+ "the same id: rename one",
		);
	}
	const registered: FScriptContractRegistration = {
		Contract: contract as Contract<unknown>,
		Bridge: bridge as IScriptContractBridge<unknown>,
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
export interface IScriptFastTransport {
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

function Registration( name: string ): FScriptContractRegistration {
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
export type FScriptContractResolver = (
	contract: Contract<unknown>,
	entity: number,
) => object | null;

/** No entity: the game's container on the other side. */
export const NoEntity = -1;

export class CSScriptBridge {
	/** Set by the engine: what answers C#'s calls. */
	public Resolver: FScriptContractResolver = () => null;

	/**
	 * Set by the engine: runs before a fast call goes into C# (the commands
	 * queued this frame first, as a slot call does).
	 */
	public BeforeCall: () => void = () => undefined;

	private _fastDepth = 0;

	private _error = "";

	private _calling = 0;

	/** A writer and a reader per depth: nothing is made per call. */
	private readonly _writers: CSSlotWriter[] = [];

	private readonly _readers: CSSlotReader[] = [];

	public constructor(
		private readonly _slots: IScriptSlotTransport | null,
		private readonly _fast: IScriptFastTransport | null = null,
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
		const call: IScriptFastCall | null = fast && {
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
				// a crossing, no MessagePack bytes
				Cross( 0 );
				if ( status === 0 ) {
					throw new Error(
						`C# ${ contract.Name }: ${ fast.TakeError() }`,
					);
				}
				return fast.View()[at]!;
			},
		};

		const slots = this._slots;
		let depth = 0;
		const slow: IScriptSlotCall = {
			Begin: ( method ) => {
				if ( !slots ) {
					throw new Error(
						`C# ${ contract.Name }: C# is not connected`,
					);
				}
				this.BeforeCall();
				depth = this._calling;
				if ( depth >= slots.Depths ) {
					throw new Error(
						`C# ${ contract.Name }: calls nested deeper than `
							+ `${ slots.Depths }`,
					);
				}
				const writer = ( this._writers[depth] ??= new CSSlotWriter(
					slots.Areas( 0, depth ),
				) ).Reset( slots.Areas( 0, depth ) );

				writer.Number( Id );
				writer.Number( entity );
				writer.Number( method );
				return writer;
			},
			Call: () => {
				const at = depth;
				const areas = slots!.Areas( 0, at );
				let answer: number;

				this._calling = at + 1;
				try {
					answer = slots!.Call( at );
				} finally {
					this._calling = at;
				}
				Cross( 0 );
				areas.Sync( answer >> 1 );
				const reader = ( this._readers[at] ??= new CSSlotReader( areas ) )
					.Reset( areas );

				if ( ( answer & 1 ) === 0 ) {
					throw new Error(
						`C# ${ contract.Name }: ${ reader.String() }`,
					);
				}
				return reader;
			},
		};

		return Bridge.Proxy( slow, call ) as T;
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
			const target = this.TargetInternal( contract, numbers[at + 1]! );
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
			Cross( 0 );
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

	/**
	 * Runs a call from C# written in the outgoing slot of `depth` (its
	 * version: viewed anew if it moved); the result goes into the same slot. 1,
	 * or 0 when it failed (the error's text in the slot).
	 */
	public ServeSlot( depth: number, version: number ): number {
		const areas = this._slots!.Areas( 1, depth );

		areas.Sync( version );
		const args = new CSSlotReader( areas );
		const result = new CSSlotWriter( areas );

		try {
			const id = args.Number();
			const entity = args.Number();
			const method = args.Number();
			const registered = ContractsById.get( id );

			if ( !registered ) {
				throw new Error(
					`TypeScript doesn't know the contract ${ id } (is its `
						+ ".contract.ts imported?)",
				);
			}
			const target = this.TargetInternal( registered.Contract, entity );

			// the arguments are read whole before the result is written
			registered.Bridge.Dispatch( target, method, args, result );
			Cross( 0 );
			return 1;
		} catch ( error ) {
			result.Reset().String( ( error as Error ).message );
			return 0;
		}
	}

	/** What implements `contract` on `entity` (or the game's), else throws. */
	private TargetInternal( contract: Contract<unknown>, entity: number ): object {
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

/** The bridge of the game's C# scripts, for DI. */
export const IScriptBridge = Contract<CSScriptBridge>(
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
		( container: CSContainer, target: object ): T => {
			let bridge: CSScriptBridge;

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

/** @deprecated Use IScriptFastCall. */
export type { IScriptFastCall as FastCall };

/** @deprecated Use IScriptSlotCall. */
export type { IScriptSlotCall as SlotCall };

/** @deprecated Use FScriptSharedAreas. */
export type { FScriptSharedAreas as SharedAreas };

/** @deprecated Use IScriptContractBridge. */
export type { IScriptContractBridge as ContractBridge };

/** @deprecated Use IScriptSlotTransport. */
export type { IScriptSlotTransport as SlotTransport };

/** @deprecated Use IScriptFastTransport. */
export type { IScriptFastTransport as FastTransport };

/** @deprecated Use FScriptContractResolver. */
export type { FScriptContractResolver as ContractResolver };

/** @deprecated Use CSScriptBridge. */
export { CSScriptBridge as ScriptBridge };
