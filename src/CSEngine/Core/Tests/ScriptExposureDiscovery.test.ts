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
	"discovers only canonical instance field decorators in %s",
	extension => {
		const directory = mkdtempSync(
			join( tmpdir(), "cse-script-exposure-" ),
		);
		const localExpose = extension === "ts"
			? "function Expose( "
				+ "_target: object, _key: string | symbol ): void {}"
			: "function Expose() {}";
		const localOther = extension === "ts"
			? "function Other( "
				+ "_target: object, _key: string | symbol ): void {}"
			: "function Other() {}";
		const typedOnly = extension === "ts"
			? "@Inspect private Private = 5;\n"
				+ "\t@Inspect protected Protected = 6;\n"
				+ "\t@Inspect readonly ReadOnly = 7;\n"
				+ "\t@Component.ExposeAs(\"  \") Blank = 8;\n"
				+ "\t@( null as unknown as ( "
				+ "target: object, key: string | symbol ) => void ) "
				+ "Unresolved = 10;"
			: "@Inspect() Called = 5;\n"
				+ "\t@Component.ExposeAs(\"\") Blank = 6;\n"
				+ "\t@Component.ExposeAs(\"ok\", \"extra\") Extra = 7;\n"
				+ "\t@Component.ExposeAs(1) NumberName = 8;";

		try {
			const file = join( directory, `Probe.${ extension }` );

			writeFileSync( file, `
import { CComponent, Expose as Inspect } from "@cse/core/Engine/Core/Component";
import * as Component from "@cse/core/Engine/Core/Component";
${ localExpose }
${ localOther }
export class CProbe extends CComponent {
	@(Inspect) Plain = 1;
	@Component.ExposeAs(" Saved Name ") Renamed = "source";
	@Expose Hidden = 2;
	@Other Skipped = 3;
	@Inspect static Static = 4;
	Legacy = 5;
	${ typedOnly }
}
` );
			const result = DiscoverScriptComponents( [file] );

			expect( result.Diagnostics ).toEqual( [] );
			expect( result.Components ).toHaveLength( 1 );
			expect( result.Components[0] ).toHaveProperty( "ExposedFields", [
				{ Name: "Plain" },
				{ Name: "Renamed", ExposedName: "Saved Name" },
				...( extension === "ts" ? [ { Name: "ReadOnly" } ] : [] ),
			] );
		} finally {
			rmSync( directory, { recursive: true, force: true } );
		}
	},
);
