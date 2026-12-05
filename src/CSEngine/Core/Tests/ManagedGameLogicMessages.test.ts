// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import {
	DispatchMainMessage,
} from "../Source/Engine/Runtime/GameLogicMessages";
import { EGameLogicMsg } from "../Source/Workers/Common/CommonEnums";

const Mvid = "661862c4-1aa0-4a54-a0d2-f974f37b0bf4";
const Delta = {
	ModuleVersionId: Mvid,
	Metadata: "AQ==",
	Il: "Ag==",
	Pdb: "Aw==",
};

it(
	"reports the actually loaded MVID and acknowledges only a completed "
		+ "managed apply",
	() => {
		const call = vi.fn();
		const runtime = {
			HotReloadSupported: true,
			ModuleVersionId: Mvid,
			ApplyHotReload: call,
		};
		const send = (
			message: object,
			target: object | null = runtime,
			loading = false,
		) => {
			const port = { postMessage: vi.fn(), close: vi.fn() };

			DispatchMainMessage(
				{ ...message, reply: port } as never, vi.fn(), {} as never,
				{} as never,
				target, loading,
			);
			expect( port.close ).toHaveBeenCalledOnce();
			expect( port.postMessage ).toHaveBeenCalledOnce();
			return port.postMessage.mock.calls[0]?.[0];
		};
		const query = { type: EGameLogicMsg.ManagedHotReloadIdentity };
		const apply = {
			type: EGameLogicMsg.ApplyManagedHotReload,
			delta: Delta,
		};

		expect( send( query ) ).toBe( Mvid );
		expect( send( query, null ) ).toBeNull();
		expect( send( query, { ...runtime, HotReloadSupported: false } ) )
			.toBeNull();
		expect( send( apply, runtime, true ) ).toBe( "deferred" );
		expect( send( { ...apply, delta: { ...Delta, Metadata: "-" } } ) )
			.toBe( "deferred" );
		expect(
			send( { ...apply, delta: { ...Delta, ModuleVersionId: "old" } } ),
		)
			.toBe( "deferred" );
		expect( call ).not.toHaveBeenCalled();
		expect( send( apply ) ).toBe( "applied" );
		expect( call ).toHaveBeenCalledExactlyOnceWith( Delta );
		call.mockImplementationOnce(
			() => {
				throw new Error( "runtime failed" );
			},
		);
		expect( send( apply ) ).toBe( "failed" );
	},
);
