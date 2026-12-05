// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
	DiscoverScriptComponents,
} from "../BuildTools/ScriptComponentDiscovery";

it.each( [ "ts", "js" ] )(
	"reads legacy exposure comments and lets real decorators win in %s",
	extension => {
		const directory = mkdtempSync(
			join( tmpdir(), "cse-script-legacy-exposure-" ),
		);
		const access = extension === "ts" ? "public " : "";

		try {
			const file = join( directory, `Probe.${ extension }` );

			writeFileSync( file, `
import { CComponent, Expose, ShowAs } from "@cse/core/Engine/Core/Component";
// @ShowAs("Comment")
@ShowAs("Real")
export class CReal extends CComponent {
	// @ExposeAs("Comment")
	@Expose
	${ access }Decorated = 1;
	// calls @Expose
	${ access }Note = 2;
}
// @ShowAs("Legacy Label")
export class CLegacy extends CComponent {
	// @Expose
	${ access }Speed = 4;
	// @ExposeAs(" Saved ")
	${ access }Title = "a";
}
` );
			const result = DiscoverScriptComponents( [file] );
			const real = result.Components.find(
				entry => entry.Name === "CReal",
			);
			const legacy = result.Components.find(
				entry => entry.Name === "CLegacy",
			);

			expect( result.Diagnostics ).toEqual( [] );
			expect( real ).toMatchObject( {
				DisplayName: "Real",
				ExposedFields: [ { Name: "Decorated" } ],
			} );
			expect( legacy ).toMatchObject( {
				DisplayName: "Legacy Label",
				ExposedFields: [
					{ Name: "Speed" },
					{ Name: "Title", ExposedName: "Saved" },
				],
			} );
		} finally {
			rmSync( directory, { recursive: true, force: true } );
		}
	},
);
