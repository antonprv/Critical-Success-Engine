// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { CSChannelHub } from "../Source/Engine/Core/Channels";
import { WireGameLogicPorts } from "../Source/Engine/Runtime/GameLogicPortWiring";

it( "connects render and UI in a build without a physics port", () => {
	const render = { onmessage: null };
	const ui = { onmessage: null };
	WireGameLogicPorts(
		{ render: render as unknown as MessagePort,
			ui: ui as unknown as MessagePort },
		new CSChannelHub(),
		{ Render: vi.fn(), Ui: vi.fn(), Physics: vi.fn() },
	);
	expect( render.onmessage ).toBeTypeOf( "function" );
	expect( ui.onmessage ).toBeTypeOf( "function" );
} );
