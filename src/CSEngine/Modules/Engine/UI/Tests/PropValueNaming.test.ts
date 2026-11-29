// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, expectTypeOf, it } from "vitest";
import type { FPropValue, PropValue } from "../Source/index";
import type { FPropValue as FLayoutPropValue, PropValue as LayoutPropValue } from "../Source/Documents/Layout";

it("keeps canonical and legacy prop value types identical through both public entrypoints", () => {
	expectTypeOf<FPropValue>().toEqualTypeOf<PropValue>();
	expectTypeOf<FLayoutPropValue>().toEqualTypeOf<LayoutPropValue>();
	expectTypeOf<FPropValue>().toEqualTypeOf<FLayoutPropValue>();
	const source = ts.createSourceFile("Widgets.ts", readFileSync(resolve(import.meta.dirname, "../Source/Documents/Widgets.ts"), "utf8"), ts.ScriptTarget.Latest, true);
	const types = source.statements.filter(ts.isTypeAliasDeclaration);
	const canonical = types.find(node => node.name.text === "FPropValue");
	const legacy = types.find(node => node.name.text === "PropValue");
	expect(canonical?.type.getText(source)).toBe("FJsonValue");
	expect(canonical?.modifiers?.some(node => node.kind === ts.SyntaxKind.ExportKeyword)).toBe(true);
	expect(legacy?.type.getText(source)).toBe("FPropValue");
	expect(ts.getJSDocDeprecatedTag(legacy!)).toBeDefined();
});

it.each([
	"Engine/UI/Source/Documents/Widgets.ts",
	"Engine/UI/Source/Documents/Layout.ts",
	"Engine/UI/Source/Documents/ProjectComponents.ts",
	"Editor/UIDesigner/Source/DesignerController.ts",
	"Editor/UIDesigner/Source/DesignerWidgetProperties.ts",
	"Editor/UIDesigner/Source/PalettePreview.vue",
])("%s uses the canonical prop value type", path => {
	const text = readFileSync(resolve(import.meta.dirname, "../../..", path), "utf8");
	const script = path.endsWith(".vue") ? text.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)![1]! : text;
	const source = ts.createSourceFile(path, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const refs: string[] = [];
	function Visit(node: ts.Node): void {
		if (ts.isTypeReferenceNode(node) && node.typeName.getText(source) === "PropValue") refs.push(node.getText(source));
		if (ts.isImportSpecifier(node) && node.name.text === "PropValue") refs.push(node.getText(source));
		ts.forEachChild(node, Visit);
	}
	Visit(source);
	expect(refs).toEqual([]);
});
