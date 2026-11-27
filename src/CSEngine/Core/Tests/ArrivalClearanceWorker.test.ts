import { afterEach, expect, it, vi } from "vitest";
import type { FArrivalSweep } from "../Source/Modules/Physics/ArrivalClearance";

const { load } = vi.hoisted( () => ( { load: vi.fn() } ) );
vi.mock( "../Source/Workers/Physics/PhysicsWasmLoader", () => ( {
	CSPhysicsWasmLoader: class {
		public Load = load;
	},
} ) );

afterEach( () => {
	vi.unstubAllGlobals();
	vi.resetModules();
} );

async function StartWorker() {
	const add = vi.fn<
		(
			type: string,
			handler: ( event: MessageEvent ) => Promise<void>,
		) => void
	>();
	const post = vi.fn();
	vi.stubGlobal( "self", { addEventListener: add, postMessage: post } );
	await import( "../Source/Modules/Physics/ArrivalClearanceWorker" );
	expect( add )
		.toHaveBeenCalledExactlyOnceWith( "message", expect.any( Function ) );
	const handle = add.mock.calls[0]![1];

	return {
		post,
		Send: ( data: unknown ) => handle(
			new MessageEvent( "message", { data } ),
		),
	};
}

function Bridge( hit: boolean ) {
	return {
		CreateWorldZUp: vi.fn(), DestroyWorld: vi.fn(),
		AddTriangleMeshShape: vi.fn( () => 12 ), AddStaticBody: vi.fn(),
		SweepSphereCast: vi.fn(), QueryResult: vi.fn( () => [Number( hit )] ),
	};
}

const sweep: FArrivalSweep = {
	vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
	origin: [2, 3, 4], direction: [0, 0, -1], distance: 6, radius: 0.5,
};

it.each( [false, true] )(
	"answers a sweep with hit=%s and releases its world",
	async hit => {
		const { post, Send } = await StartWorker();
		const bridge = Bridge( hit );
		load.mockResolvedValue( bridge );
		await Send( { type: "unrelated" } );
		expect( post ).not.toHaveBeenCalled();
		const vertices = hit ? sweep.vertices : [];
		await Send( { type: "arrival-sweep", sweep: { ...sweep, vertices } } );
		expect( bridge.CreateWorldZUp ).toHaveBeenCalledOnce();
		expect( bridge.AddTriangleMeshShape )
			.toHaveBeenCalledTimes( Number( hit ) );
		if ( hit ) {
			expect( bridge.AddTriangleMeshShape )
				.toHaveBeenCalledWith( vertices, 1, 1, 1 );
			expect( bridge.AddStaticBody.mock.calls[0]?.[0] ).toBe( 12 );
		}
		expect( bridge.SweepSphereCast ).toHaveBeenCalledExactlyOnceWith(
			...sweep.origin, ...sweep.direction, sweep.distance, sweep.radius,
			1, 1,
			0,
		);
		expect( bridge.DestroyWorld ).toHaveBeenCalledOnce();
		expect( post ).toHaveBeenCalledExactlyOnceWith( { clear: !hit } );
	},
);

it(
	"reports a missing Z-up export and destroys an initialized world on "
		+ "failure",
	async () => {
		const { post, Send } = await StartWorker();
		const message = { type: "arrival-sweep", sweep };
		load.mockResolvedValueOnce( {} );
		await Send( message );
		expect( post )
			.toHaveBeenLastCalledWith(
				{ error: "Error: Z-up physics unavailable" },
			);
		const bridge = Bridge( false );
		bridge.SweepSphereCast.mockImplementation(
			() => {
				throw new Error( "Sweep failed" );
			},
		);
		load.mockResolvedValueOnce( bridge );
		await Send( message );
		expect( bridge.DestroyWorld ).toHaveBeenCalledOnce();
		expect( post )
			.toHaveBeenLastCalledWith( { error: "Error: Sweep failed" } );
	},
);
