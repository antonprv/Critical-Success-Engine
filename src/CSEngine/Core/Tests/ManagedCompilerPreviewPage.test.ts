// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import {
	LinkManagedCompilerPreview,
} from "../Source/Workers/OrchestratorUtils/ManagedCompilerPreview";
import {
	EditorManagedCompilerReply, EditorManagedCompilerRequest,
	EditorManagedMethodResult, EditorManagedMethodSave,
} from "../Source/Workers/Protocol/EditorPreviewProtocol";

const Mvid = "661862c4-1aa0-4a54-a0d2-f974f37b0bf4";
const Origin = "http://127.0.0.1:5321";
const Delta = {
	ModuleVersionId: Mvid,
	Metadata: "AQ==",
	Il: "Ag==",
	Pdb: "Aw==",
};

it.each( ["applied", "deferred", "failed", null] as const )(
	"only advances the compiler if the game worker replies applied (%s)",
	async result => {
		const parent = { postMessage: vi.fn() };
		const listeners = new Map<string, EventListener>();
		const page = {
			parent, setTimeout, clearTimeout,
			addEventListener: ( key: string, handler: EventListener ) => (
				listeners.set( key, handler )
			),
			removeEventListener: ( key: string ) => listeners.delete( key ),
		};
		let receive!: ( data: object ) => void;
		const hot = {
			on: vi.fn( ( key, fn ) => {
				expect( key ).toBe( EditorManagedCompilerReply );
				receive = fn;
			} ),
			off: vi.fn(),
			send: vi.fn( ( key, request ) => {
				expect( key ).toBe( EditorManagedCompilerRequest );
				const requestId = request.requestId;

				if ( request.action === "start" ) {
					receive(
						{ requestId, Status: "ready", ModuleVersionId: Mvid },
					);
				}
				if ( request.action === "prepare" ) {
					receive( { requestId: requestId + 1, Status: "failed" } );
					receive(
						{ requestId, Status: "prepared", Id: 31, ...Delta },
					);
				}
				if ( request.action === "ack" ) {
					receive(
						{ requestId, Status: "acknowledged", Id: request.id },
					);
				}
			} ),
		};
		const game = {
			ManagedHotReloadIdentity: vi.fn( async () => Mvid ),
			ApplyManagedHotReload: vi.fn( async () => result ),
		};

		LinkManagedCompilerPreview(
			game,
			hot as never,
			page as never,
			Origin,
			"play-ticket",
		);
		try {
			await vi.waitFor( () => expect( hot.send ).toHaveBeenCalledOnce() );
			expect( hot.send ).toHaveBeenCalledWith(
				EditorManagedCompilerRequest,
				expect.objectContaining(
					{ action: "start", mvid: Mvid, token: "play-ticket" },
				),
			);
			const save = listeners.get( "message" )!;
			const data = {
				type: EditorManagedMethodSave,
				id: 8,
				source: "Source/Counter.cs",
				text: "return 3;",
			};

			save( { data, source: {}, origin: Origin } as never );
			save(
				{
					data,
					source: parent,
					origin: "http://127.0.0.1:5322",
				} as never,
			);
			expect( hot.send ).toHaveBeenCalledOnce();
			save( { data, source: parent, origin: Origin } as never );
			await vi.waitFor(
				() => expect( parent.postMessage ).toHaveBeenCalledOnce(),
			);
			expect( game.ApplyManagedHotReload )
				.toHaveBeenCalledExactlyOnceWith( Delta );
			expect( parent.postMessage ).toHaveBeenCalledWith( {
				type: EditorManagedMethodResult, id: 8,
				result: result ?? "failed",
			}, Origin );
			if ( result === "applied" || result === "deferred" ) {
				expect( hot.send.mock.calls.at( -1 )?.[1] )
					.toMatchObject(
						{
							action: "ack",
							id: 31,
							applied: result === "applied",
						},
					);
			}
			else {
				expect( hot.send.mock.calls.at( -1 )?.[1] )
					.toMatchObject( { action: "stop" } );
				expect(
					hot.send.mock.calls.some(
						( [ , data ] ) => data.action === "ack",
					),
				).toBe( false );
			}
		}
		finally {
			listeners.get( "pagehide" )?.( {} as never );
		}
		expect( listeners.size ).toBe( 0 );
	},
);
