// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { LoadScriptsWasm } from "../Source/ScriptsWasmLoader";

it( "still loads an older bundle without managed hot reload exports", async () => {
	const start = vi.fn( () => "LegacyCounter" );
	const backend = await LoadScriptsWasm( "file:///legacy/dotnet.js", async () => ( {
		dotnet: {
			create: async () => ( {
				getConfig: () => ( { mainAssemblyName: "LegacyGame" } ),
				setModuleImports: vi.fn(),
				getAssemblyExports: async () => ( {
					CSEngine: { Browser: { ScriptExports: {
						Start: start, SlotDepths: () => 0,
					} } },
				} ),
			} ),
		},
	} ) );

	expect( start ).toHaveBeenCalledWith( "LegacyGame" );
	expect( backend.Names ).toEqual( ["LegacyCounter"] );
	expect( backend.HotReloadSupported ).toBe( false );
	expect( () => backend.ApplyHotReload?.( {
		ModuleVersionId: "old", Metadata: "AQ==", Il: "Ag==", Pdb: "Aw==",
	} ) ).toThrow( "unsupported or stale" );
} );
