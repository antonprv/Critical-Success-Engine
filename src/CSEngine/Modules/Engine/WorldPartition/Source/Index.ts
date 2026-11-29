import type {
	FWorldInstanceAddress, CSWorldRuntime,
} from "../../WorldRuntime/Source/Index.ts";

export interface FPartitionCell {
	readonly Id: string;
	readonly Instances: readonly FWorldInstanceAddress[];
	readonly Bounds?: FPartitionBounds;
}

type FPartitionPosition = readonly [number, number, number];

export interface FPartitionBounds {
	readonly Min: FPartitionPosition;
	readonly Max: FPartitionPosition;
}

export interface FPartitionSource {
	readonly Position: FPartitionPosition;
	readonly Radius: number;
	readonly Priority: number;
}

export interface FCellDemand {
	readonly Id: string;
	readonly Priority: number;
}

/** Reconciles demand from the current set of sources against a cell budget. */
export class CSWorldPartition {
	private readonly cells = new Map<string, readonly FWorldInstanceAddress[]>();

	private readonly bounds = new Map<string, FPartitionBounds>();

	private readonly resident = new Map<string, FWorldInstanceAddress[]>();

	private readonly retiring = new Set<string>();

	private tail: Promise<void> = Promise.resolve();

	public constructor(
		private readonly runtime: Pick<
			CSWorldRuntime<unknown>,
			"load" | "unload"
		>,
		cells: readonly FPartitionCell[],
		private readonly budget: number,
	) {
		if ( !Number.isSafeInteger( budget ) || budget < 0 ) {
			throw new RangeError( "Invalid resident cell budget" );
		}
		const addresses = new Set<string>();

		for ( const cell of cells ) {
			if ( this.cells.has( cell.Id ) ) {
				throw new Error( `Duplicate partition cell "${ cell.Id }"` );
			}
			if ( cell.Bounds ) {
				const { Min, Max } = cell.Bounds;

				if ( !Min.every( ( value, axis ) => Number.isFinite( value )
					&& Number.isFinite( Max[axis] ) && value <= Max[axis]! ) ) {
					throw new RangeError(
						`Invalid bounds for partition cell "${ cell.Id }"`,
					);
				}
				this.bounds.set( cell.Id, { Min: [...Min], Max: [...Max] } );
			}
			const instances = cell.Instances.map( ( address ) => {
				const key = JSON.stringify(
					[address.locationId, address.instanceId],
				);

				if ( addresses.has( key ) ) {
					throw new Error(
						`Instance belongs to multiple cells: ${ key }`,
					);
				}
				addresses.add( key );

				return Object.freeze( { ...address } );
			} );
			this.cells.set( cell.Id, instances );
		}
	}

	/**
	 * Select bounded cells intersecting each source sphere in partition
	 * coordinates.
	 */
	public async UpdateFromSources(
		sources: readonly FPartitionSource[],
	): Promise<void> {
		const demand: FCellDemand[] = [];

		for ( const { Position, Radius, Priority } of sources ) {
			if ( !Position.every( Number.isFinite )
			|| !Number.isFinite( Radius )
				|| Radius < 0 || !Number.isFinite( Priority ) ) {
				throw new RangeError( "Invalid partition source" );
			}
			for ( const [Id, { Min, Max }] of this.bounds ) {
				const distance = Position.map(
					( value, axis ) => Math.max(
						Min[axis]! - value,
						0,
						value - Max[axis]!,
					),
				);

				if ( Math.hypot( ...distance ) <= Radius ) {
					demand.push( { Id, Priority } );
				}
			}
		}
		await this.Update( demand );
	}

	/** A demand snapshot includes all sources. Larger priorities win. */
	public async Update( demand: readonly FCellDemand[] ): Promise<void> {
		const priorities = new Map<string, number>();

		for ( const { Id, Priority } of demand ) {
			if ( !this.cells.has( Id ) || !Number.isFinite( Priority ) ) {
				throw new Error(
					`Invalid demand for partition cell "${ Id }"`,
				);
			}
			const previous = priorities.get( Id ) ?? -Infinity;
			priorities.set( Id, Math.max( Priority, previous ) );
		}
		const wanted = new Set( [...priorities]
			.sort( ( [a, first], [b, second] ) => (
				second - first || Number( a > b ) - Number( a < b )
			) )
			.slice( 0, this.budget )
			.map( ( [id] ) => id ) );
		const result = this.tail.then( () => this.ReconcileInternal( wanted ) );
		this.tail = result.catch( () => undefined );
		await result;
	}

	private async ReconcileInternal( wanted: ReadonlySet<string> ): Promise<void> {
		for ( const [id, instances] of this.resident ) {
			if ( wanted.has( id ) && !this.retiring.has( id ) ) {
				continue;
			}
			this.retiring.add( id );
			while ( instances.length > 0 ) {
				await this.runtime.unload( instances.at( -1 )! );
				instances.pop();
			}
			this.resident.delete( id );
			this.retiring.delete( id );
		}
		for ( const id of wanted ) {
			const instances = this.resident.get( id ) ?? [];
			this.resident.set( id, instances );
			for ( const address of this.cells.get( id )!
				.slice( instances.length ) ) {
				await this.runtime.load( address );
				instances.push( address );
			}
		}
	}
}

/** Legacy constructor name. Same function as {@link CSWorldPartition}. */
export { CSWorldPartition as WorldPartition };

/** @deprecated Use FPartitionCell. */
export type { FPartitionCell as PartitionCell };

/** @deprecated Use FPartitionBounds. */
export type { FPartitionBounds as PartitionBounds };

/** @deprecated Use FPartitionSource. */
export type { FPartitionSource as PartitionSource };

/** @deprecated Use FCellDemand. */
export type { FCellDemand as CellDemand };
