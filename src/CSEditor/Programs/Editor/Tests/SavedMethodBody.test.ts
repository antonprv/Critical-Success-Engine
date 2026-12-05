// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { DescribeSavedMethodBody, DescribeSavedPlayChange } from "../Source/SavedMethodBody";

const Before = `export class Counter {
	public Value = 1;

	public Read(): number {
		return this.Value;
	}

	public Write(next: number): void {
		this.Value = next;
	}
}
`;

function Changed(source: string, from: string, to: string): string {
	return source.replace(from, to);
}

describe("saved method bodies", () => {
	it("names the one method body that changed", () => {
		const after = Changed(Before, "return this.Value;", "return this.Value + 3;");
		expect(DescribeSavedMethodBody(Before, after)).toEqual({
			componentName: "Counter",
			methodName: "Read",
			body: "\n\t\treturn this.Value + 3;\n\t",
		});
	});

	it("keeps a local constant inside the changed body", () => {
		const after = Changed(
			Before,
			"return this.Value;",
			"const extra = 3;\n\t\treturn this.Value + extra;",
		);
		expect(DescribeSavedMethodBody(Before, after)?.body).toContain("const extra = 3;");
	});

	it("leaves identical, structural and unsupported edits unnamed", () => {
		expect(DescribeSavedMethodBody(Before, Before)).toBeNull();
		expect(DescribeSavedMethodBody(
			Before,
			Changed(Before, "public Value = 1;", "public Value = 2;"),
		)).toBeNull();
		expect(DescribeSavedMethodBody(
			Before,
			Changed(Before, "return this.Value;", "return 1;").replace(
				"this.Value = next;",
				"this.Value = next + 1;",
			),
		)).toBeNull();
		expect(DescribeSavedMethodBody(
			Before,
			Changed(Before, "Write(next: number)", "Write(next: string)"),
		)).toBeNull();
		expect(DescribeSavedMethodBody(
			Before,
			Changed(Before, "export class Counter", "// note\nexport class Counter"),
		)).toBeNull();
		expect(DescribeSavedMethodBody(
			Before,
			`${Before}\nexport class Extra { public Go(): void { return; } }\n`,
		)).toBeNull();
		const constructed = `class Built {\n\tconstructor() { this.Value = 1; }\n}\n`;
		expect(DescribeSavedMethodBody(
			constructed,
			Changed(constructed, "this.Value = 1;", "this.Value = 2;"),
		)).toBeNull();
		const fixed = `class Box {\n\tpublic static Label(): string { return "a"; }\n\tpublic get Size(): number { return 1; }\n}\n`;
		expect(DescribeSavedMethodBody(fixed, Changed(fixed, "return \"a\";", "return \"b\";"))).toBeNull();
		expect(DescribeSavedMethodBody(fixed, Changed(fixed, "return 1;", "return 2;"))).toBeNull();
		expect(DescribeSavedMethodBody("class Broken { public Go() { return \"", "class Broken { public Go() { return \"x\" } }")).toBeNull();
		expect(DescribeSavedMethodBody("/* {", "/* {}")).toBeNull();
		expect(DescribeSavedMethodBody("class `", "class ``")).toBeNull();
	});

	it("reads a decorated generic method and ignores braces in text", () => {
		const source = [
			"export abstract class Counter<T> extends Base<T> {",
			"\tpublic options = { brace: \"{\" };",
			"\t/** { not a method } */",
			"\t@Expose()",
			"\tpublic override async Read<T>(value: Array<T>): Promise<T> {",
			"\t\tconst text = `brace ${ this.options.brace ? \"{\" : \"}\" }`;",
			"\t\treturn value[0]!;",
			"\t}",
			"}",
			"",
		].join("\n");
		const after = Changed(source, "return value[0]!;", "return value[1]!;");
		expect(DescribeSavedMethodBody(source, after)).toEqual({
			componentName: "Counter",
			methodName: "Read",
			body: "\n\t\tconst text = `brace ${ this.options.brace ? \"{\" : \"}\" }`;\n\t\treturn value[1]!;\n\t",
		});
	});

	it("rejects source it cannot classify as one method body", () => {
		const open = "class Open { public Go(): void { return 1; }";
		expect(DescribeSavedMethodBody(open, `${open} }`)).toBeNull();
		const decision = "class Choice {\n\tif (ready) { return; }\n\tpublic Value = 1;\n}\n";
		expect(DescribeSavedMethodBody(decision, decision.replace("= 1", "= 2"))).toBeNull();
		const nested = "class Box { public options = { inner: { a: 1 } }; public Go(): number { return 1; } }\n";
		expect(DescribeSavedMethodBody(nested, nested.replace("return 1", "return 2"))?.methodName).toBe("Go");
		expect(DescribeSavedMethodBody("class Top { public Go(): number { return 1; } }\n", "class Top { public Go(): number { return 2; } }\n")?.componentName).toBe("Top");
		const spaced = "class C {\n\t@Expose ()\n\tpublic Go(): void { return 1; }\n}\n";
		expect(DescribeSavedMethodBody(spaced, spaced.replace("return 1", "return 2"))?.methodName).toBe("Go");
		const block = "class C { { return 1; } public Go(): number { return 1; } }\n";
		expect(DescribeSavedMethodBody(block, block.replace("public Go(): number { return 1; }", "public Go(): number { return 3; }"))?.body).toContain("return 3");
		const oddities = [
			"class C { public Go { return 1; } }",
			"class C { public Go(): string { return `${ \"abc\"`; } }",
			"class C { public Go( { return 1; } }",
			"class C { public Go(): number! { return 1; } }",
			"class C { public Go: number { return 1; } }",
			"class C { public Go): number { return 1; } }",
			"class C { public Go>(): void { return 1; } }",
			"class C { 1Go(): void { return 1; } }",
			"class C { public Go(): void { return \"hi; } }",
			"class C { public ) Go(): void { return 1; } }",
			"class C { call() public Go(): void { return 1; } }",
			"class C {: { return 1; } }",
			"class C { public Go(): Array< { return 1; } }",
			"class",
			"const text = `${ 1",
			"class Named extends Bare",
			"class C { public Go(): string { return \"a\\b\"; } }",
			"class C { public Go(): string { return \"a\nb\"; } }",
			"class C { public Go(): string { return \"abc; } }",
			"class C { public Go(): string { return `pre\\${not}`; } }",
			"class C { public Go(): string { return `${ (() => { return 1; })() }`; } }",
			"class C { public Go(): string { return `${ \"a\"; } }",
			"/*\n{ }\n*/\nclass C { public Go(): void { return 1; } }\n",
			"class C {\n\t@Expose( )\n\tpublic Go(): void { return 1; }\n}\n",
		];
		for (const source of oddities) {
			expect(DescribeSavedMethodBody(source, `${source}\n`)).toBeNull();
		}
	});

	it("names a method on the class that changed and skips an unnamed class", () => {
		const source = "const made = class { public Go(): number { return 1; } };\nexport class Second { public Go(): number { return 1; } }\n";
		const after = source.replace("class Second { public Go(): number { return 1; }", "class Second { public Go(): number { return 4; }");
		expect(DescribeSavedMethodBody(source, after)?.componentName).toBe("Second");
		expect(DescribeSavedMethodBody("declare class Ambient;", "declare class Ambient {}")).toBeNull();
		expect(DescribeSavedMethodBody("class {", "class { go() { return 1; } }")).toBeNull();
	});
});

describe("saved Play changes", () => {
	it("defers a structural edit and ignores a comment-only save", () => {
		const after = Changed(Before, "return this.Value;", "return this.Value + 3;");
		expect(DescribeSavedPlayChange(Before, after).kind).toBe("method");
		expect(DescribeSavedPlayChange(Before, Before)).toEqual({ kind: "unchanged" });
		expect(DescribeSavedPlayChange(
			Before,
			Changed(Before, "export class Counter", "// note\nexport class Counter"),
		)).toEqual({ kind: "unchanged" });
		expect(DescribeSavedPlayChange(
			Before,
			Changed(Before, "public Value = 1;", "public Value = 2;"),
		)).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange(
			`const Speed = 1;\n${Before}`,
			`const Speed = 2;\n${Before}`,
		)).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange("/* open", "class Counter {}")).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange("class Counter {}", "/* open")).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange(
			"class Counter { public Value = \"a//b\"; }\n",
			"class Counter { public Value = \"a//c\"; }\n",
		)).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange(
			"class Counter { public Value = \"a\\b\"; }\n",
			"class Counter { public Value = \"a\\c\"; }\n",
		)).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange(
			"class Counter { public Value = \"a\n\"; }\n",
			"class Counter { public Value = \"b\"; }\n",
		)).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange(
			"class Counter { public Value = `line\nstill`; }\n// one\n",
			"class Counter { public Value = `line\nstill`; }\n// two\n",
		)).toEqual({ kind: "unchanged" });
		expect(DescribeSavedPlayChange(
			"class Counter { public Value = `no end; }\n",
			"class Counter { public Value = `no end`; }\n",
		)).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange(
			"class Counter { public Value = 1 / 2; }\n",
			"class Counter { public Value = 1 / 3; }\n",
		)).toEqual({ kind: "deferred" });
		expect(DescribeSavedPlayChange(
			"class Counter { /* one */ public Value = 1; }\n",
			"class Counter { /* two */ public Value = 1; }\n",
		)).toEqual({ kind: "unchanged" });
	});
});
