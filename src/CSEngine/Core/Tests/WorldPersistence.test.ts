import {
	ReadWorldPositionSave,
	WriteWorldPositionSave,
} from "@cse/world-persistence";
import { expect, it } from "vitest";
import { Encode } from "../../Modules/Common/DataStream/Source/MessagePack.ts";

const door = { locationId: "town", instanceId: "east", localEntityId: "door" };

it( "migrates renamed addresses and drops removed entities", () => {
	const west = { ...door, instanceId: "west" };
	const renamed = { ...door, localEntityId: "gate" };
	const bytes = WriteWorldPositionSave( [
		{ ...door, position: [3, 4, 5] },
		{ ...west, position: [1, 2, 3] },
	] );
	const read = ReadWorldPositionSave(
		bytes,
		address => address.instanceId === "east" ? renamed : undefined,
	);

	expect( read( renamed ) ).toEqual( [3, 4, 5] );
	expect( read( door ) ).toBeUndefined();
	expect( read( west ) ).toBeUndefined();
	expect( () => ReadWorldPositionSave( bytes, () => renamed ) )
		.toThrow( "Duplicate migrated world position address" );
	expect(
		() => ReadWorldPositionSave(
			bytes,
			() => ( { ...door, instanceId: "" } ),
		),
	)
		.toThrow( "Invalid migrated world position address" );
} );

it( "round-trips a position independently of adjacent instances", () => {
	const bytes = WriteWorldPositionSave(
		[{ ...door, position: [3, -2, 0.5] }],
	);
	const read = ReadWorldPositionSave( bytes );

	expect( read( door ) ).toEqual( [3, -2, 0.5] );
	expect( Object.isFrozen( read( door ) ) ).toBe( true );
	expect( read( { ...door, instanceId: "west" } ) ).toBeUndefined();
} );

it(
	"rejects unknown versions, invalid positions and duplicate addresses",
	() => {
		const delta = { ...door, position: [1, 2, 3] as const };
		const row = ["town", "east", "door", [1, 2, 3]];

		expect(
			() => ReadWorldPositionSave(
				Encode( ["cse-world-positions", 2, []] ),
			),
		)
			.toThrow( "Unsupported world position save" );
		expect(
			() => ReadWorldPositionSave(
				Encode( ["cse-world-positions", 1, [row, row]] ),
			),
		)
			.toThrow( "Duplicate world position address" );
		expect( () => WriteWorldPositionSave( [delta, delta] ) )
			.toThrow( "Duplicate world position address" );
		expect(
			() => WriteWorldPositionSave(
				[{ ...door, position: [1, NaN, 3] }],
			),
		)
			.toThrow( "Invalid world position row" );
	},
);
