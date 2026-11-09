// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";

interface Collector {
	push( promise: Promise<void> ): void;
}

interface Registry {
	asyncPipelines: boolean;
	getForRender( object: object, collector: Collector | null ): unknown;
	updateForRender( object: object ): void;
	whenReady(): Promise<void>;
	dispose(): void;
}

// Exercise the carried renderer's implementation, not a stand-in for it.
const source = new URL(
	"../Vendor/three/src/renderers/common/Pipelines.js", import.meta.url,
).href;
const { default: Pipelines } = await import( /* @vite-ignore */ source ) as {
	default: new ( ...args: unknown[] ) => Registry;
};

describe( "background pipeline readiness", () => {
	it(
		"waits for an existing cached compile and jobs added while waiting",
		async () => {
			const registry = new Pipelines( {}, {}, {} );
			let finishFirst!: () => void;
			let finishSecond!: () => void;
			const first = new Promise<void>(
				( resolve ) => ( finishFirst = resolve ),
			);
			const second = new Promise<void>(
				( resolve ) => ( finishSecond = resolve ),
			);
			let started = false;
			const collectors = new Set<Collector>();

			registry.asyncPipelines = true;
			registry.getForRender = ( _, collector ) => {
				collectors.add( collector! );
				if ( !started ) {
					started = true;
					collector!.push( first );
				}
			};
			registry.updateForRender( {} );
			registry.updateForRender( {} ); // cache hit: no new compilation
			expect( collectors.size ).toBe( 1 );
			let ready = false;
			const waiting = registry.whenReady().then( () => ( ready = true ) );

			await Promise.resolve();
			expect( ready ).toBe( false );
			registry.getForRender = ( _, collector ) => collector!.push(
				second,
			);
			registry.updateForRender( {} );
			finishFirst();
			await Promise.resolve();
			await Promise.resolve();
			expect( ready ).toBe( false );
			finishSecond();
			await waiting;
			expect( ready ).toBe( true );
			registry.dispose();
			await registry.whenReady();
		},
	);

	it(
		"retires a failed job so a later readiness wait can recover",
		async () => {
			const registry = new Pipelines( {}, {}, {} );
			let fail!: ( error: Error ) => void;
			const job = new Promise<void>( ( _, reject ) => ( fail = reject ) );

			registry.asyncPipelines = true;
			registry.getForRender = ( _, collector ) => collector!.push( job );
			registry.updateForRender( {} );
			const waiting = registry.whenReady();
			const rejected = expect( waiting ).rejects.toThrow( "device lost" );

			fail( new Error( "device lost" ) );
			await rejected;
			await registry.whenReady();
			registry.dispose();
		},
	);

	it(
		"clears pending references on disposal and keeps synchronous draws "
			+ "unchanged",
		async () => {
			const registry = new Pipelines( {}, {}, {} );

			registry.getForRender = ( _, collector ) => expect( collector )
				.toBeNull();
			registry.updateForRender( {} );
			await registry.whenReady();
			registry.asyncPipelines = true;
			registry.getForRender = ( _, collector ) => collector!.push(
				new Promise<void>( () => undefined ),
			);
			registry.updateForRender( {} );
			registry.dispose();
			await registry.whenReady();
		},
	);
} );
