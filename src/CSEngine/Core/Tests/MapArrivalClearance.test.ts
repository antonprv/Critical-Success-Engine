import { expect, it, vi } from "vitest";
import { CreateMapArrivalClearance } from "../../Modules/Engine/MapPhysics/Source/Index.ts";
import { IsArrivalClear } from "../Source/Modules/Physics/ArrivalClearance.ts";

vi.mock( "../Source/Modules/Physics/ArrivalClearance.ts", () => ( { IsArrivalClear: vi.fn() } ) );

const geometry = {
	LevelId: "yard",
	Positions: new Float32Array( [0, 0, 0, 1, 0, 0, 0, 1, 0] ),
	Indices: new Uint32Array( [2, 0, 1] ),
};
const destination = { LocationId: "yard", AnchorId: "entry" };

it.each( [[Infinity, 2], [0, 2], [0.5, NaN], [0.5, 0]] )(
	"rejects an invalid sweep radius %s or approach height %s",
	( radius, height ) => expect( () => CreateMapArrivalClearance( () => geometry, radius, height ) ).toThrow( RangeError ),
);

it( "checks the destination geometry and forwards the anchored sweep to Physics", async () => {
	const resolve = vi.fn( async () => geometry );
	const signal = new AbortController().signal;
	const check = CreateMapArrivalClearance( resolve, 0.5, 2 );
	vi.mocked( IsArrivalClear ).mockResolvedValueOnce( false );
	await expect( check( "player", destination, [1, 2, 3], signal ) ).resolves.toBe( false );
	expect( resolve ).toHaveBeenCalledWith( destination, signal );
	expect( IsArrivalClear ).toHaveBeenCalledWith( {
		vertices: [0, 1, 0, 0, 0, 0, 1, 0, 0],
		origin: [1, 2, 5], direction: [0, 0, -1], distance: 2, radius: 0.5,
	}, signal );
} );

it( "does not start Physics when the destination is wrong or the resolver completes after cancellation", async () => {
	vi.mocked( IsArrivalClear ).mockClear();
	const controller = new AbortController();
	const wrong = CreateMapArrivalClearance( async () => ( { ...geometry, LevelId: "hall" } ), 0.5, 2 );
	await expect( wrong( "player", destination, [0, 0, 0], controller.signal ) ).rejects.toThrow( /another location/ );
	const reason = new Error( "Travel interrupted" );
	const cancelled = CreateMapArrivalClearance( async () => {
		controller.abort( reason );
		return geometry;
	}, 0.5, 2 );
	await expect( cancelled( "player", destination, [0, 0, 0], controller.signal ) ).rejects.toBe( reason );
	expect( IsArrivalClear ).not.toHaveBeenCalled();
} );
