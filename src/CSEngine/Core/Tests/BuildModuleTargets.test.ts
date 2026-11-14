// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProjectPlugin, ProjectVirtualId } from "../BuildTools/ProjectPlugin";

describe( "target-specific generated imports", () => {
	for ( const mode of [ "development", "test", "production" ] ) {
		for ( const target of [ "Game", "Editor" ] as const ) {
			it(
				`${ target } / ${ mode } only references compatible entries`,
				async () => {
					const directory = mkdtempSync(
						join( tmpdir(), "cse-targets-" ),
					);

					try {
						const modules = [
							"Runtime",
							"Developer",
							"Editor",
						].map(
							( type ) => ( {
								Name: `Test${ type }`, Type: type,
								Entry: `${ type }.ts`,
							} ),
						);
						writeFileSync(
							join( directory, "Test.cseproject" ),
							JSON.stringify( {
								Name: "Test", Modules: modules,
							} ),
						);
						// Entries deliberately do not exist: excluded imports
						// must not be resolved by the bundler, even when the
						// tools are not installed.
						const plugin = ProjectPlugin(
							{ Default: directory, Target: target },
						) as unknown as {
							configResolved(
								config: { command: string; mode: string; }
							): void;
							load( id: string ): Promise<string>;
						};
						plugin.configResolved( { command: "build", mode } );
						const source = await plugin.load(
							`\0${ ProjectVirtualId }`,
						);

						for ( const module of modules ) {
							const allowed = module.Type === "Runtime"
						|| target === "Editor"
							|| ( module.Type === "Developer"
								&& mode === "development" );
							const entry = `import(${ JSON.stringify(
								join( directory, module.Entry ),
							) })`;
							expect( source.includes( entry ), module.Type )
								.toBe( allowed );
						}
					} finally {
						rmSync( directory, { recursive: true, force: true } );
					}
				},
			);
		}
	}
} );
