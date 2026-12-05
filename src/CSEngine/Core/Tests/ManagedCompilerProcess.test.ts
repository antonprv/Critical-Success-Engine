// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn } from "node:child_process";
import { expect, it } from "vitest";
import { CSManagedCompilerProcess } from "../BuildTools/ManagedCompilerProcess";

const Mvid = "661862c4-1aa0-4a54-a0d2-f974f37b0bf4";

function Compiler( mode = "" ) {
	const child = spawn( process.execPath, ["-e", `
		const { createInterface } = require("node:readline");
		const send = message => console.log(JSON.stringify(message));
		const mvid = ${ JSON.stringify( Mvid ) };
		const mode = ${ JSON.stringify( mode ) };
		if (mode !== "wait") send({Status:"ready",ModuleVersionId:mode === "stale" ? "other" : mvid});
		createInterface({input:process.stdin}).on("line", line => {
			const request = JSON.parse(line);
			if (mode === "stall") return;
			if (mode === "oversized") return process.stdout.write("x".repeat(4 * 1024 * 1024 + 1));
			if (request.Source) send({Status:"prepared",Id:1,ModuleVersionId:mvid,Metadata:"AQ==",Il:"Ag==",Pdb:"Aw=="});
			else send({Status:request.Accept ? "accepted" : "discarded",Id:request.Accept ?? request.Discard});
		});
	`], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true } );

	return { child, session: new CSManagedCompilerProcess( child, Mvid ) };
}

it(
	"owns a compiler, rejects stale acknowledgements and waits for close",
	async () => {
		const { child, session } = Compiler();

		try {
			await session.Ready;
			const prepared = await session.Prepare(
				"Source/Counter.cs",
				"return 3;",
			);

			expect( prepared ).toMatchObject( { Status: "prepared", Id: 1 } );
			await expect( session.Acknowledge( 2, true ) ).rejects
				.toThrow( "pending delta" );
			await expect(
				session.Prepare( "Source/Counter.cs", "return 4;" ),
			).rejects.toThrow();
			await expect( session.Acknowledge( 1, true ) ).resolves
				.toBeUndefined();
		} finally {
			await session.Close();
		}
		expect( child.exitCode !== null || child.signalCode !== null )
			.toBe( true );
	},
);

it( "cancels a pending compiler startup", async () => {
	const { session } = Compiler( "wait" );
	const ready = expect( session.Ready ).rejects.toThrow();

	await session.Close();
	await ready;
} );

it.each( ["stale", "oversized"] )(
	"closes a child after a %s response",
	async mode => {
		const { child, session } = Compiler( mode );

		try {
			if ( mode === "stale" ) {
				await expect( session.Ready ).rejects.toThrow( "MVID" );
			}
			else {
				await session.Ready;
				await expect(
					session.Prepare( "Source/Counter.cs", "return 3;" ),
				)
					.rejects.toThrow( "too large" );
			}
		} finally {
			await session.Close();
		}
		expect( child.exitCode !== null || child.signalCode !== null )
			.toBe( true );
	},
);

it( "cancels an in-flight request on Stop", async () => {
	const { session } = Compiler( "stall" );

	await session.Ready;
	const pending = expect(
		session.Prepare( "Source/Counter.cs", "return 3;" ),
	).rejects.toThrow();

	await session.Close();
	await pending;
} );
