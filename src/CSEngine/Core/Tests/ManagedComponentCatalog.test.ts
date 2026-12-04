// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createHash } from "node:crypto";
import {
	mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import {
	CSManagedComponentCatalogRevision,
	ManagedComponentManifestPath,
	ReadManagedComponentManifest,
} from "../BuildTools/ManagedComponentCatalog";

const Configuration = "Debug";
const ModuleVersionId = "11111111-2222-4333-8444-555555555555";

interface FManifestFixture {
	AssemblyName: string;
	ModuleVersionId: string;
	AssemblyFile: string;
	AssemblySha256: string;
	Components: Array<{
		Name: string;
		FullName: string;
		DisplayName: string;
		ScriptAliases: string[];
		Members: Array<{
			Name: string;
			DeclaringType: string;
			Type: string;
			Kind: "field" | "property";
			Writable: boolean;
			Exposed: boolean;
			DisplayName: string | null;
		}>;
		SourceLocations: Array<{ File: string; Line: number; Column: number; }>;
	}>;
}

function Fixture() {
	const directory = mkdtempSync( join( tmpdir(), "cse-managed-catalog-" ) );
	const output = join(
		directory, "Binaries", "Scripts", Configuration,
		"net10.0", "browser-wasm",
	);
	const source = join( directory, "Source", "Scripts" );
	const manifestFile = ManagedComponentManifestPath(
		directory, "Game.csproj", Configuration,
	);
	mkdirSync( output, { recursive: true } );
	mkdirSync( source, { recursive: true } );
	mkdirSync( dirname( manifestFile ), { recursive: true } );
	const assembly = join( output, "Game.dll" );
	writeFileSync( assembly, "compiled managed assembly" );
	writeFileSync(
		join( source, "BallWatcher.cs" ),
		"public sealed class BallWatcher {}",
	);
	const manifest: FManifestFixture = {
		AssemblyName: "Game",
		ModuleVersionId,
		AssemblyFile:
			"Binaries/Scripts/Debug/net10.0/browser-wasm/Game.dll",
		AssemblySha256: createHash( "sha256" )
			.update( readFileSync( assembly ) )
			.digest( "hex" ),
		Components: [{
			Name: "BallWatcher",
			FullName: "Game.Scripts.BallWatcher",
			DisplayName: "Ball Watcher",
			ScriptAliases: ["BallWatcher", "Watcher"],
			Members: [{
				Name: "HudKey", DeclaringType: "Game.Scripts.BallWatcher",
				Type: "System.String", Kind: "field", Writable: true,
				Exposed: true, DisplayName: "HUD key",
			}, {
				Name: "InternalState",
				DeclaringType: "Game.Scripts.BallWatcher",
				Type: "System.Int32", Kind: "field", Writable: true,
				Exposed: false, DisplayName: null,
			}],
			SourceLocations: [{
				File: "Source/Scripts/BallWatcher.cs", Line: 19, Column: 2,
			}],
		}],
	};
	const writeManifest = (): void => {
		writeFileSync( manifestFile, JSON.stringify( manifest ) );
	};
	writeManifest();

	return {
		directory, output, source, assembly, manifestFile, manifest,
		writeManifest,
		dispose: () => rmSync( directory, { recursive: true, force: true } ),
	};
}

it( "reads only the manifest tied to the current project assembly", () => {
	const fixture = Fixture();

	try {
		expect( ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toEqual( {
			AssemblyName: "Game",
			ModuleVersionId,
			Components: fixture.manifest.Components,
		} );
	}
	finally {
		fixture.dispose();
	}
} );

it( "keeps Inspector exposure separate from assignment eligibility", () => {
	const fixture = Fixture();

	try {
		const catalog = ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		);
		expect( catalog.Components[0]!.Members ).toEqual( [
			{
				Name: "HudKey", DeclaringType: "Game.Scripts.BallWatcher",
				Type: "System.String", Kind: "field", Writable: true,
				Exposed: true, DisplayName: "HUD key",
			},
			{
				Name: "InternalState",
				DeclaringType: "Game.Scripts.BallWatcher",
				Type: "System.Int32", Kind: "field", Writable: true,
				Exposed: false, DisplayName: null,
			},
		] );
	}
	finally {
		fixture.dispose();
	}
} );

it.each( [
	{ Exposed: "yes", DisplayName: null },
	{ Exposed: false, DisplayName: "Alias" },
	{ Exposed: true, DisplayName: "" },
] )( "rejects malformed Inspector exposure metadata", invalid => {
	const fixture = Fixture();

	try {
		Object.assign( fixture.manifest.Components[0]!.Members[0]!, invalid );
		fixture.writeManifest();
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /member (exposure policy|display name)/i );
	}
	finally {
		fixture.dispose();
	}
} );

it( "defaults older manifests to non-exposed managed members", () => {
	const fixture = Fixture();

	try {
		const member = fixture.manifest.Components[0]!.Members[0]!;
		delete ( member as Partial<typeof member> ).Exposed;
		delete ( member as Partial<typeof member> ).DisplayName;
		fixture.writeManifest();
		expect( ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		).Components[0]!.Members[0] ).toMatchObject( {
			Exposed: false, DisplayName: null,
		} );
	}
	finally {
		fixture.dispose();
	}
} );

it( "preserves only matching, exposed managed collection shapes", () => {
	const fixture = Fixture();

	try {
		const member = fixture.manifest.Components[0]!.Members[0]!;
		const read = () => {
			fixture.writeManifest();
			const catalog = ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			);

			return catalog.Components[0]!.Members[0];
		};
		const collection = { Kind: "list", ElementType: "System.Int32" };
		Object.assign( member, { Type: "System.Numerics.Vector2", VectorDefault: { X: 1.5, Y: -2 } } );
		expect( read() ).toHaveProperty( "VectorDefault", { X: 1.5, Y: -2 } );
		Object.assign( member, { VectorDefault: { X: 1.5, Y: -2, Z: 0 } } );
		expect( read ).toThrow( /vector default/i );
		Object.assign( member, { VectorDefault: { X: 1e100, Y: -2 } } );
		expect( read ).toThrow( /vector default/i );
		Reflect.deleteProperty( member, "VectorDefault" );
		Object.assign( member, { Type: "Game.CustomAxes", DisplayHint: "Vector2" } );
		expect( read() ).toHaveProperty( "DisplayHint", "Vector2" );
		Object.assign( member, { DisplayHint: "Unknown" } );
		expect( read() ).not.toHaveProperty( "DisplayHint" );
		Reflect.deleteProperty( member, "DisplayHint" );
		const objectMembers = [{ Name: "Value", Type: "System.Double" }];
		Object.assign( member, { ObjectMembers: objectMembers } );
		expect( read() ).toHaveProperty( "ObjectMembers", objectMembers );
		Object.assign( member, { ObjectMembers: [...objectMembers, ...objectMembers] } );
		expect( read ).toThrow( /object members/i );
		Reflect.deleteProperty( member, "ObjectMembers" );
		Object.assign( member, { Type: "System.Int32", Slider: { Minimum: 0, Maximum: 10, Default: -3 } } );
		expect( read() ).toHaveProperty( "Slider", { Minimum: 0, Maximum: 10, Default: -3 } );
		Object.assign( member, { Slider: { Minimum: 0, Maximum: 10, Default: 0.5 } } );
		expect( read ).toThrow( /slider/i );
		Object.assign( member, { Slider: { Minimum: 0.5, Maximum: 10 } } );
		expect( read ).toThrow( /slider/i );
		Reflect.deleteProperty( member, "Slider" );

		Object.assign( member, {
			Type: "System.Int32[]", Collection: collection, CollectionDefault: [0, -7],
		} );
		expect( read() ).toHaveProperty( "CollectionDefault", [0, -7] );
		Object.assign( member, { CollectionDefault: [0.5] } );
		expect( read ).toThrow( /collection default/i );
		Reflect.deleteProperty( member, "CollectionDefault" );
		expect( read() ).toHaveProperty( "Collection", collection );
		Object.assign( member, { Type: "System.String[]" } );
		expect( read ).toThrow( /collection/i );
		Object.assign( member, { Type: "System.Int32[]", Exposed: false, DisplayName: null } );
		expect( read ).toThrow( /collection/i );
	} finally {
		fixture.dispose();
	}
} );

it( "preserves and validates exposed enum names and defaults", () => {
	const fixture = Fixture();

	try {
		const member = fixture.manifest.Components[0]!.Members[0]!;
		const read = () => {
			fixture.writeManifest();
			return ReadManagedComponentManifest( fixture.directory, "Game.csproj", Configuration ).Components[0]!.Members[0];
		};
		Object.assign( member, { Type: "Game.Mode", EnumNames: ["Idle", "Running"] } );
		expect( read() ).toMatchObject( { Type: "Game.Mode", EnumNames: ["Idle", "Running"] } );
		expect( read() ).not.toHaveProperty( "EnumDefault" );
		Object.assign( member, { EnumDefault: "Running" } );
		expect( read() ).toHaveProperty( "EnumDefault", "Running" );
		Object.assign( member, { EnumDefault: "running" } );
		expect( read ).toThrow( /enum/i );
		Object.assign( member, { EnumDefault: 1 } );
		expect( read ).toThrow( /enum/i );
		Object.assign( member, { EnumNames: undefined, EnumDefault: "Running" } );
		expect( read ).toThrow( /enum/i );
		Object.assign( member, {
			EnumNames: ["Idle", "Running"], Kind: "property",
		} );
		expect( read ).toThrow( /enum/i );
		Object.assign( member, { EnumDefault: undefined, Kind: "field" } );
		Object.assign( member, { EnumNames: ["Idle", "Idle"] } );
		expect( read ).toThrow( /enum/i );
	} finally {
		fixture.dispose();
	}
} );

it( "rejects a stale manifest after the managed assembly changes", () => {
	const fixture = Fixture();

	try {
		writeFileSync( fixture.assembly, "new assembly bytes" );
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /assembly hash/i );
	}
	finally {
		fixture.dispose();
	}
} );

it( "rejects assembly artifacts outside the selected configuration", () => {
	const fixture = Fixture();

	try {
		fixture.manifest.AssemblyFile =
			"Binaries/Scripts/Release/net10.0/browser-wasm/Game.dll";
		fixture.writeManifest();
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /assembly path/i );
	}
	finally {
		fixture.dispose();
	}
} );

it(
	"rejects duplicate managed component keys before publishing metadata",
	() => {
		const fixture = Fixture();

		try {
			fixture.manifest.Components.push( {
				...fixture.manifest.Components[0]!,
				Name: "Other",
				FullName: "Game.Scripts.Other",
				ScriptAliases: ["Watcher"],
			} );
			fixture.writeManifest();
			expect( () => ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			) ).toThrow( /duplicate managed component key/i );
		}
		finally {
			fixture.dispose();
		}
	},
);

it(
	"drops source hints that escape Source through traversal or a junction",
	() => {
		const fixture = Fixture();

		try {
			const outside = join( fixture.directory, "Outside" );
			mkdirSync( outside );
			writeFileSync( join( outside, "Secret.cs" ), "secret" );
			writeFileSync( join( fixture.directory, "Outside.cs" ), "outside" );
			symlinkSync(
				outside,
				join( fixture.source, "External" ),
				"junction",
			);
			fixture.manifest.Components[0]!.SourceLocations.push(
				{ File: "Source/../Outside.cs", Line: 1, Column: 1 },
				{
					File: "Source/Scripts/External/Secret.cs",
					Line: 2,
					Column: 1,
				},
			);
			fixture.writeManifest();
			const catalog = ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			);
			expect( catalog.Components[0]!.SourceLocations ).toEqual( [
				{ File: "Source/Scripts/BallWatcher.cs", Line: 19, Column: 2 },
			] );
		}
		finally {
			fixture.dispose();
		}
	},
);

it( "rejects an assembly reached through a nested junction", () => {
	const fixture = Fixture();

	try {
		const outside = join( fixture.directory, "OutsideBundle" );
		mkdirSync( outside );
		const externalAssembly = join( outside, "Game.dll" );
		writeFileSync( externalAssembly, "compiled managed assembly" );
		symlinkSync( outside, join( fixture.output, "External" ), "junction" );
		fixture.manifest.AssemblyFile =
			"Binaries/Scripts/Debug/net10.0/browser-wasm/"
			+ "External/Game.dll";
		fixture.manifest.AssemblySha256 = createHash( "sha256" )
			.update( readFileSync( externalAssembly ) )
			.digest( "hex" );
		fixture.writeManifest();
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /assembly path/i );
	}
	finally {
		fixture.dispose();
	}
} );

it( "rejects a configuration output junction into another build", () => {
	const fixture = Fixture();

	try {
		const other = join( fixture.directory, "OtherBuild" );
		mkdirSync( other );
		writeFileSync(
			join( other, "Game.dll" ), readFileSync( fixture.assembly ),
		);
		rmSync( fixture.output, { recursive: true, force: true } );
		symlinkSync( other, fixture.output, "junction" );
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /assembly path/i );
	}
	finally {
		fixture.dispose();
	}
} );

it.each( ["publish", "AppBundle"] )(
	"rejects the %s copy rather than the pre-trim compiler TargetPath",
	folder => {
		const fixture = Fixture();

		try {
			const nested = join( fixture.output, folder );
			mkdirSync( nested );
			writeFileSync(
				join( nested, "Game.dll" ),
				readFileSync( fixture.assembly ),
			);
			fixture.manifest.AssemblyFile =
				"Binaries/Scripts/Debug/net10.0/browser-wasm/"
				+ folder + "/Game.dll";
			fixture.writeManifest();
			expect( () => ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			) ).toThrow( /assembly path/i );
		}
		finally {
			fixture.dispose();
		}
	},
);

it( "keeps last-good managed metadata through a failed later revision", () => {
	const fixture = Fixture();
	const manager = new CSManagedComponentCatalogRevision();

	try {
		const catalog = ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		);
		manager.Begin( 1 );
		manager.Succeed( 1, catalog );
		expect( manager.Snapshot ).toEqual( {
			state: "ready", revision: 1, completed: 1, successful: 1,
			error: null, catalog,
		} );
		manager.Begin( 2 );
		expect( manager.Snapshot ).toMatchObject( {
			state: "building", revision: 2, completed: 1, successful: 1,
			error: null, catalog,
		} );
		manager.Fail( 2, "compiler failed" );
		expect( manager.Snapshot ).toEqual( {
			state: "failed", revision: 2, completed: 2, successful: 1,
			error: "compiler failed", catalog,
		} );
	}
	finally {
		fixture.dispose();
	}
} );

it( "ignores a completion from an obsolete managed build revision", () => {
	const fixture = Fixture();
	const manager = new CSManagedComponentCatalogRevision();

	try {
		const catalog = ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		);
		manager.Begin( 1 );
		manager.Begin( 2 );
		manager.Succeed( 1, catalog );
		expect( manager.Snapshot ).toMatchObject( {
			state: "building", revision: 2, completed: 0, successful: 0,
			catalog: null,
		} );
		manager.Succeed( 2, catalog );
		expect( manager.Snapshot ).toMatchObject( {
			state: "ready", revision: 2, completed: 2, successful: 2,
			catalog,
		} );
	}
	finally {
		fixture.dispose();
	}
} );

it.each( [
	[null, /manifest is invalid/],
	[[], /manifest is invalid/],
	[{ AssemblyName: "" }, /invalid assembly name/],
	[{ AssemblyName: "Bad/Name" }, /assembly name is invalid/],
	[{ ModuleVersionId: "not-a-guid" }, /module version id is invalid/],
	[{ AssemblySha256: "not-a-hash" }, /assembly hash is invalid/],
	[{ Components: null }, /declarations are invalid/],
	[{ Components: [null] }, /declaration is invalid/],
] as const )(
	"rejects malformed catalog envelope and component declarations %#",
	( invalid, diagnostic ) => {
		const fixture = Fixture();

		try {
			const document = invalid === null || Array.isArray( invalid )
				? invalid : { ...fixture.manifest, ...invalid };
			writeFileSync( fixture.manifestFile, JSON.stringify( document ) );
			expect( () => ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			) ).toThrow( diagnostic );
		}
		finally {
			fixture.dispose();
		}
	},
);

it.each( [
	[{ Name: " BallWatcher" }, /invalid component name/],
	[{ DisplayName: 42 }, /display name is invalid/],
	[{ DisplayName: "Bad\nName" }, /display name is invalid/],
	[{ ScriptAliases: null }, /aliases are invalid/],
	[{ ScriptAliases: ["Bad,Alias"] }, /duplicate managed component key/],
	[
		{ ScriptAliases: ["Watcher", "Watcher"] },
		/duplicate managed component key/,
	],
	[{ Members: null }, /member metadata is invalid/],
	[{ Members: [null] }, /member metadata is invalid/],
	[{ SourceLocations: null }, /source locations are invalid/],
	[{ SourceLocations: [null] }, /source location is invalid/],
	[{ SourceLocations: [{ File: "Source/A.cs", Line: 0, Column: 1 }] },
		/source coordinates are invalid/],
	[{ SourceLocations: [{ File: "Source/A.cs", Line: 1, Column: -1 }] },
		/source coordinates are invalid/],
] as const )(
	"rejects malformed component metadata %#",
	( invalid, diagnostic ) => {
		const fixture = Fixture();

		try {
			Object.assign( fixture.manifest.Components[0]!, invalid );
			fixture.writeManifest();
			expect( () => ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			) ).toThrow( diagnostic );
		}
		finally {
			fixture.dispose();
		}
	},
);

it.each( [
	[{ Kind: "method" }, /member kind is invalid/],
	[{ Writable: "yes" }, /member write policy is invalid/],
	[{ Name: 17 }, /invalid member name/],
] as const )(
	"rejects invalid member declaration %#",
	( invalid, diagnostic ) => {
		const fixture = Fixture();

		try {
			Object.assign(
				fixture.manifest.Components[0]!.Members[0]!,
				invalid,
			);
			fixture.writeManifest();
			expect( () => ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			) ).toThrow( diagnostic );
		}
		finally {
			fixture.dispose();
		}
	},
);

it( "rejects repeated full names even when the aliases differ", () => {
	const fixture = Fixture();

	try {
		fixture.manifest.Components.push( {
			...fixture.manifest.Components[0]!, ScriptAliases: ["Other"],
		} );
		fixture.writeManifest();
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /duplicate managed component key/ );
	}
	finally {
		fixture.dispose();
	}
} );

it( "normalizes redundant full-name aliases and optional source hints", () => {
	const fixture = Fixture();

	try {
		const component = fixture.manifest.Components[0]!;
		const location = component.SourceLocations[0]!;
		component.ScriptAliases.push( component.FullName );
		component.SourceLocations.push(
			{ ...location },
			{ File: "Source/Scripts/Missing.cs", Line: 1, Column: 1 },
			{ File: "Source/Scripts", Line: 1, Column: 1 },
			{ File: "Outside.cs", Line: 1, Column: 1 },
			{ File: "Source//Scripts/BallWatcher.cs", Line: 1, Column: 1 },
			{ File: "Source/./Scripts/BallWatcher.cs", Line: 1, Column: 1 },
			{ File: "Source/C:/Outside.cs", Line: 1, Column: 1 },
			{ File: "Source/Scripts/..\\Outside.cs", Line: 1, Column: 1 },
			{
				File: "Source/Scripts/../Scripts/BallWatcher.cs",
				Line: 1,
				Column: 1,
			},
			{ File: "/Source/Scripts/BallWatcher.cs", Line: 1, Column: 1 },
		);
		delete ( component as Partial<typeof component> ).DisplayName;
		const member = component.Members[0]!;
		member.Kind = "property";
		member.Writable = false;
		fixture.writeManifest();
		const read = () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		);
		expect( read().Components[0] ).toMatchObject( {
			DisplayName: null,
			ScriptAliases: ["BallWatcher", "Watcher"],
			SourceLocations: [location],
			Members: [{ ...member }, component.Members[1]],
		} );
		rmSync( join( fixture.directory, "Source" ), { recursive: true } );
		expect( read().Components[0]!.SourceLocations ).toEqual( [] );
	}
	finally {
		fixture.dispose();
	}
} );

it( "rejects non-project manifests and non-file assembly artifacts", () => {
	const fixture = Fixture();

	try {
		expect( () => ManagedComponentManifestPath(
			fixture.directory, "Game.json", Configuration,
		) ).toThrow( /project file is invalid/ );
		expect( () => ReadManagedComponentManifest(
			fixture.assembly, "Game.csproj", Configuration,
		) ).toThrow( /project root is invalid/ );
		rmSync( fixture.assembly );
		mkdirSync( fixture.assembly );
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /assembly path escapes/ );
	}
	finally {
		fixture.dispose();
	}
} );

it( "rejects a manifest root redirected outside the project", () => {
	const fixture = Fixture();
	const outside = mkdtempSync( join( tmpdir(), "cse-managed-external-" ) );

	try {
		const managed = join( fixture.directory, "Saved", "Cache", "Managed" );
		rmSync( managed, { recursive: true } );
		symlinkSync( outside, managed, "junction" );
		expect( () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		) ).toThrow( /manifest path escapes/ );
	}
	finally {
		fixture.dispose();
		rmSync( outside, { recursive: true, force: true } );
	}
} );

it( "bounds manifest and assembly sizes before reading them", () => {
	const fixture = Fixture();

	try {
		const read = () => ReadManagedComponentManifest(
			fixture.directory, "Game.csproj", Configuration,
		);
		truncateSync( fixture.manifestFile, 16 * 1024 * 1024 + 1 );
		expect( read ).toThrow( /manifest is too large/ );
		fixture.writeManifest();
		truncateSync( fixture.assembly, 256 * 1024 * 1024 + 1 );
		expect( read ).toThrow( /assembly is too large/ );
	}
	finally {
		fixture.dispose();
	}
} );

it(
	"rejects invalid revisions, ignores stale failures and closes permanently",
	() => {
		const fixture = Fixture();
		const manager = new CSManagedComponentCatalogRevision();

		try {
			const catalog = ReadManagedComponentManifest(
				fixture.directory, "Game.csproj", Configuration,
			);
			expect( () => manager.Begin( 0 ) )
				.toThrow( /revisions must increase/ );
			expect( () => manager.Begin( 1.5 ) )
				.toThrow( /revisions must increase/ );
			manager.Begin( 1 );
			manager.Begin( 2 );
			const building = manager.Snapshot;
			manager.Fail( 1, new Error( "stale" ) );
			expect( manager.Snapshot ).toBe( building );
			manager.Fail( 2, new Error( "x".repeat( 5000 ) ) );
			expect( manager.Snapshot.error ).toBe( "x".repeat( 4096 ) );
			const failed = manager.Snapshot;
			manager.Succeed( 2, catalog );
			manager.Fail( 2, "duplicate" );
			expect( manager.Snapshot ).toBe( failed );
			manager.SetAbsent();
			expect( manager.Snapshot ).toEqual( {
				state: "absent", revision: 0, completed: 0, successful: 0,
				error: null, catalog: null,
			} );
			manager.Begin( 1 );
			manager.Close();
			const closed = manager.Snapshot;
			manager.Begin( 2 );
			manager.Succeed( 1, catalog );
			manager.Fail( 1, "closed" );
			manager.SetAbsent();
			expect( manager.Snapshot ).toBe( closed );
		}
		finally {
			fixture.dispose();
		}
	},
);
