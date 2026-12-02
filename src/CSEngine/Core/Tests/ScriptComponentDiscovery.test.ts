// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
	DiscoverScriptComponents,
} from "../BuildTools/ScriptComponentDiscovery";

let root: string;
const Base =
	"import { CComponent as Base } from \"@cse/core/Engine/Core/Component\";";

function Put( name: string, source: string ): string {
	const path = join( root, name );

	writeFileSync( path, source );
	return path;
}

beforeEach( () => {
	root = mkdtempSync( join( tmpdir(), "cse-script-component-" ) );
} );
afterEach( () => rmSync( root, { recursive: true, force: true } ) );

it(
	"discovers real exported TS and ESM JS descendants without evaluating "
		+ "modules",
	() => {
		const parent = Put(
			"Base.ts",
			Base + "\nexport abstract class Parent extends Base {}",
		);
		const direct = Put( "Direct.ts", Base + `
		function Fail(): void { throw new Error("Never execute gameplay while discovering components"); }
		Fail();
		export class CDirect extends Base { public Speed = 3; }
		export { CDirect as LegacyDirect };
		class CHidden extends Base {}
		export interface NotAClass {}
	` );
		const js = Put( "Derived.js", `
		import { Parent as Imported } from "./Base.js";
		export default class CJs extends Imported { Count = 4; }
	` );
		const result = DiscoverScriptComponents( [parent, direct, js] );

		expect( result.Diagnostics ).toEqual( [] );
		expect( result.Components ).toEqual( [
			{
				Name: "CDirect",
				File: direct,
				Export: "CDirect",
				Text: expect.stringContaining( "public Speed = 3" ),
				ScriptAliases: ["LegacyDirect"],
			},
			{
				Name: "CJs",
				File: js,
				Export: "default",
				Text: expect.stringContaining( "Count = 4" ),
			},
		] );
	},
);

it(
	"distinguishes real inheritance from a same-named fake base and excludes "
		+ "non-runtime exports",
	() => {
		const fake = Put( "Fake.ts", `
			class CComponent {}
			export class CLookalike extends CComponent {}
			const Parent: new () => { x: number } = class { x = 1; };
			export class CObject extends Parent {}
		` );
		const local = Put( "Local.ts", Base + `
		export abstract class CAbstract extends Base {}
		class CTypeOnly extends Base {}
		export type { CTypeOnly };
		class CAlias extends Base {}
		export { CAlias as PublicAlias };
		class CCanonical extends Base {}
		export { CCanonical as OtherName, CCanonical };
		export class CGeneric<T> extends Base {}
		export class CRequired extends Base { constructor(value: number) { super(); } }
		export class CPrivate extends Base { private constructor() { super(); } }
		export class CProtected extends Base { protected constructor() { super(); } }
		export class CInherited extends CProtected {}
		export class COptional extends Base { constructor(value = 1) { super(); } }
	` );
		const reexport = Put(
			"Barrel.ts",
			"export { PublicAlias as Reexported } from \"./Local\";",
		);
		const result = DiscoverScriptComponents( [fake, local, reexport] );

		expect( result.Components.map( entry => [entry.Name, entry.Export] ) )
			.toEqual( [
				["CAlias", "PublicAlias"], ["CCanonical", "CCanonical"],
				["COptional", "COptional"],
			] );
		expect( result.Diagnostics.join( "\n" ) ).toContain( "CRequired" );
		expect( result.Diagnostics.join( "\n" ) ).toContain( "CPrivate" );
		expect( result.Diagnostics.join( "\n" ) ).toContain( "CProtected" );
		expect( result.Diagnostics.join( "\n" ) ).toContain( "CInherited" );
		expect( result.Diagnostics.join( "\n" ) ).toContain( "CGeneric" );
	},
);

it(
	"preserves inherited component traits and script aliases in the catalog",
	() => {
		const file = Put( "Traits.ts", Base + [
			"import { ShowAs } from \"@cse/core/Engine/Core/Component\";",
			"import { CStaticBody } from "
				+ "\"@cse/core/Engine/Components/Physics/PhysicsBodies\";",
			"import { CMeshRenderer } from "
				+ "\"@cse/core/Engine/Components/MeshRenderer\";",
			"import { CMaterial } from "
				+ "\"@cse/core/Engine/Components/Material\";",
			"abstract class CGroupBase extends Base { public static readonly "
				+ "bRequiresTransform = false; }",
			"export class CGroupChild extends CGroupBase {}",
			"@ShowAs(\"Named Group\")",
			"export class CNamedGroup extends CGroupBase {}",
			"export class CBodyChild extends CStaticBody {}",
			"export class CMeshChild extends CMeshRenderer {}",
			"export class CMaterialChild extends CMaterial {}",
			"class CAlias extends Base {}",
			"export { CAlias as LegacyAlias };",
		].join( "\n" ) );
		const result = DiscoverScriptComponents( [file] );

		expect( result.Diagnostics ).toEqual( [] );
		const byName = new Map(
			result.Components.map( entry => [entry.Name, entry] ),
		);
		expect( byName.get( "CGroupChild" ) )
			.toMatchObject( { bRequiresTransform: false } );
		expect( byName.get( "CNamedGroup" ) ).toMatchObject( {
			DisplayName: "Named Group", bRequiresTransform: false,
		} );
		expect( byName.get( "CBodyChild" ) )
			.toMatchObject( { bOwnsPhysicsBody: true } );
		expect( byName.get( "CMeshChild" ) )
			.toMatchObject( { RenderOwnership: "Mesh Renderer" } );
		expect( byName.get( "CMaterialChild" ) )
			.toMatchObject( { RenderOwnership: "Material" } );
		expect( byName.get( "CAlias" ) )
			.toMatchObject(
				{ Export: "LegacyAlias", ScriptAliases: ["LegacyAlias"] },
			);
	},
);

it(
	"does not infer non-spatial traits from arbitrary static effects or "
		+ "decorators",
	() => {
		const file = Put( "DynamicTraits.ts", Base + [
			"function Identity(_target: unknown) {}",
			"function Field(_target: unknown, _context: unknown) {}",
			"abstract class CGroup extends Base { static bRequiresTransform = "
			+ "false; }",
			"export class CBlock extends CGroup { static {} }",
			"export class CComputed extends CGroup { static [\"Other\"] = 1; }",
			"export class COverride extends CGroup { static override "
				+ "\"bRequiresTransform\" "
			+ "= true; }",
			"export class CGetter extends Base { static get "
				+ "bRequiresTransform() { "
			+ "return false; } }",
			"export class CField extends Base { @Field static "
				+ "bRequiresTransform = "
			+ "false; }",
			"@Identity",
			"export class CDecorated extends CGroup {}",
			"export class CInherited extends CGroup { constructor() { super(); "
				+ "} }",
		].join( "\n" ) );
		const result = DiscoverScriptComponents( [file] );
		expect( result.Diagnostics ).toEqual( [] );
		const byName = new Map(
			result.Components.map( entry => [entry.Name, entry] ),
		);

		for ( const name of [
			"CBlock",
			"CComputed",
			"COverride",
			"CGetter",
			"CField",
			"CDecorated",
		] ) {
			expect( byName.get( name ) ).toBeDefined();
			expect( byName.get( name ) ).not
				.toHaveProperty( "bRequiresTransform" );
		}
		expect( byName.get( "CInherited" ) )
			.toMatchObject( { bRequiresTransform: false } );
	},
);

it(
	"does not infer a static trait from duplicate JavaScript assignments",
	() => {
		const file = Put(
			"Duplicate.js",
			Base
		+ "\nexport class CDuplicate extends Base { static bRequiresTransform "
		+ "= false; static bRequiresTransform = true; }",
		);
		const result = DiscoverScriptComponents( [file] );
		expect( result.Diagnostics ).toEqual( [] );
		expect( result.Components ).toHaveLength( 1 );
		expect( result.Components[0] ).not
			.toHaveProperty( "bRequiresTransform" );
	},
);

it( "uses real ShowAs symbols rather than matching decorator spelling", () => {
	const file = Put( "Display.ts", Base + [
		"import { ShowAs as Label } from \"@cse/core/Engine/Core/Component\";",
		"function ShowAs(_name: string) { return (_target: unknown) => {}; }",
		"@Label(\"Actual Name\")",
		"export class CNamed extends Base {}",
		"@ShowAs(\"Imposter\")",
		"export class CFakeName extends Base {}",
		"@((() => (_target: unknown) => {})())",
		"export class CDynamicFactory extends Base {}",
		"const Name = String(17);",
		"@Label(Name)",
		"export class CComputedName extends Base {}",
		"@Label(\"   \")",
		"export class CBlankName extends Base {}",
	].join( "\n" ) );
	const result = DiscoverScriptComponents( [file] );

	expect( result.Diagnostics ).toEqual( [] );
	expect( result.Components.find( entry => entry.Name === "CNamed" ) )
		.toMatchObject( { DisplayName: "Actual Name" } );
	expect( result.Components.find( entry => entry.Name === "CFakeName" ) )
		.not.toHaveProperty( "DisplayName" );
	for ( const name of ["CDynamicFactory", "CComputedName", "CBlankName"] ) {
		const entry = result.Components.find( item => item.Name === name );
		expect( entry ).toBeDefined();
		expect( entry ).not.toHaveProperty( "DisplayName" );
	}
} );

it(
	"observes additions, renames, edits and removals on real files, reporting "
		+ "broken syntax",
	() => {
		const path = Put(
			"Saved.ts",
			Base + "\nexport class CBefore extends Base {}",
		);

		expect(
			DiscoverScriptComponents( [path] ).Components
				.map( item => item.Name ),
		).toEqual( ["CBefore"] );
		Put(
			"Saved.ts",
			Base + "\nexport class CAfter extends Base { public Speed = 9; }",
		);
		expect( DiscoverScriptComponents( [path] ).Components ).toEqual( [
			{
				Name: "CAfter",
				File: path,
				Export: "CAfter",
				Text: expect.stringContaining( "Speed = 9" ),
			},
		] );
		Put( "Saved.ts", Base + "\nexport class CAfter extends Base {" );
		expect( DiscoverScriptComponents( [path] ).Diagnostics.join( "\n" ) )
			.toContain( "'}' expected" );
		expect( DiscoverScriptComponents( [] ) )
			.toEqual( { Components: [], Diagnostics: [] } );
	},
);

it(
	"does not discover transitive classes outside the selected source set",
	() => {
		Put( "Excluded.ts", Base + "\nexport class CExcluded extends Base {}" );
		const file = Put(
			"Allowed.ts",
			"export { CExcluded } from \"./Excluded\";\nexport const value = "
				+ "1;",
		);

		expect( DiscoverScriptComponents( [file] ).Components ).toEqual( [] );
	},
);

it(
	"discovers actual template classes and canonical exports rather than "
		+ "duplicate aliases",
	() => {
		const file = resolve(
			import.meta.dirname,
			"../../../Templates/Blank/Source/Scripts/LandingToast.ts",
		);
		const result = DiscoverScriptComponents( [file] );

		expect( result.Diagnostics ).toEqual( [] );
		expect( result.Components ).toEqual( [
			{
				Name: "CLandingToast",
				File: file,
				Export: "CLandingToast",
				Text: expect.stringContaining( "public override Start()" ),
				ScriptAliases: ["LandingToast"],
			},
		] );
	},
);

it(
	"reports missing sources, non-module files and invalid compiler "
		+ "configuration",
	() => {
		const missing = join( root, "Missing.ts" );
		const global = Put( "Global.js", "class CGlobal {}" );
		const invalid = Put( "tsconfig.json", "{" );

		expect(
			() => DiscoverScriptComponents(
				[global],
				join( root, "missing.json" ),
			),
		).toThrow( "Cannot read file" );
		expect( () => DiscoverScriptComponents( [global], invalid ) ).toThrow();
		Put(
			"tsconfig.json",
			"{\"compilerOptions\":{\"target\":\"not-a-target\"}}",
		);
		expect( () => DiscoverScriptComponents( [global], invalid ) )
			.toThrow( "target" );
		Put(
			"tsconfig.json",
			"{\"compilerOptions\":{\"allowJs\":true,\"moduleDetection\":\"legacy\"}}",
		);
		const result = DiscoverScriptComponents( [missing, global], invalid );

		expect( result.Components ).toEqual( [] );
		expect( result.Diagnostics )
			.toEqual( ["Source could not be read: " + missing] );
	},
);

it(
	"reports semantic errors and inheritance cycles instead of publishing "
		+ "invalid components",
	() => {
		const broken = Put(
			"Broken.ts",
			Base
				+ "\nexport class CBroken extends Base { Speed: number = "
				+ "'bad'; }",
		);
		const cycle = Put(
			"Cycle.ts",
			"export class A extends B {}\nexport class B extends A {}",
		);
		const valid = Put(
			"Valid.ts",
			Base + "\nexport class CValid extends Base {}",
		);
		const result = DiscoverScriptComponents( [broken, cycle, valid] );

		expect( result.Components.map( item => item.Name ) )
			.toEqual( ["CValid"] );
		expect( result.Diagnostics.join( "\n" ) )
			.toContain( "not assignable to type 'number'" );
		expect( result.Diagnostics.join( "\n" ) )
			.toContain(
				"referenced directly or indirectly in its own base expression",
			);
	},
);
