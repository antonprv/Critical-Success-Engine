// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { CSPhysicsStepClock } from "../Source/Engine/Core/PhysicsStepClock";

it(
	"maps loading-filtered game time only in the observed physics world",
	() => {
		const clock = new CSPhysicsStepClock();

		expect( clock.ToRaw( 1, 0 ) ).toBeNull();
		expect( clock.ToRaw( 0, 0 ) ).toBeNull();
		clock.Observe( 1, 0, 1 );
		expect( clock.ToRaw( 1, 0.5 ) ).toBeNull();
		expect( clock.ToRaw( 1, 1.5 ) ).toBe( 0.5 );
		clock.Reset();
		expect( clock.ToRaw( 1, 1.5 ) ).toBeNull();
		clock.Observe( 2, 100, 2 );
		expect( clock.ToRaw( 2, 2.25 ) ).toBe( 100.25 );
		expect( clock.ToRaw( 1, 2.25 ) ).toBeNull();
		clock.Observe( 2, 103, 5 );
		expect( clock.ToRaw( 2, 4.5 ) ).toBe( 102.5 );
		clock.Observe( 2, 106, 6 );
		expect( clock.ToRaw( 2, 5.5 ) ).toBeNull();
		expect( clock.ToRaw( 2, 6 ) ).toBe( 106 );
		clock.Observe( 0, 104, 6 );
		expect( clock.ToRaw( 2, 6 ) ).toBeNull();
	},
);
