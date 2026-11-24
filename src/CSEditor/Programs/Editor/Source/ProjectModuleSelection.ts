import ts from "typescript";

function StaticRules(text: string) {
	const source = ts.createSourceFile("Rules.ts", text, ts.ScriptTarget.Latest, true);
	const exported = source.statements.filter(ts.isExportAssignment);
	if (exported.length !== 1 || exported[0]!.isExportEquals) return;
	let value = exported[0]!.expression;
	while (ts.isSatisfiesExpression(value) || ts.isAsExpression(value) || ts.isParenthesizedExpression(value)) {
		value = value.expression;
	}
	if (!ts.isObjectLiteralExpression(value)) return;
	const properties = new Map<string, ts.ArrayLiteralExpression>();
	for (const property of value.properties) {
		if (!ts.isPropertyAssignment(property)
			|| !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
			|| !ts.isArrayLiteralExpression(property.initializer)
			|| !property.initializer.elements.every(ts.isStringLiteral)
			|| properties.has(property.name.text)) return;
		properties.set(property.name.text, property.initializer);
	}
	const selected = properties.get("PrivateDependencies");
	// A commented list can be edited directly in Code without losing notes.
	if (selected && /\/\/|\/\*/.test(selected.getText(source))) return;
	const names = (list?: ts.ArrayLiteralExpression) =>
		list?.elements.map((element) => (element as ts.StringLiteral).text) ?? [];
	return { source, value, selected, Private: names(selected), Public: names(properties.get("PublicDependencies")) };
}

export function ReadModuleSelection(text: string): { Private: string[]; Public: string[] } | undefined {
	const rules = StaticRules(text);
	return rules && { Private: rules.Private, Public: rules.Public };
}

export function UpdateModuleSelection(text: string, choices: readonly string[], available: readonly string[]): string | undefined {
	const rules = StaticRules(text);
	if (!rules || choices.some((name) => !available.includes(name))) return;
	const keep = rules.Private.filter((name) => !available.includes(name) || choices.includes(name));
	const next = [...keep, ...choices.filter((name) => !keep.includes(name))];
	if (next.length === rules.Private.length && next.every((name, index) => name === rules.Private[index])) return text;
	const { selected, source, value } = rules;
	if (!selected) {
		const start = value.getStart(source) + 1;
		const newline = text.slice(start, value.end).includes("\n") ? "\n\t" : " ";
		return text.slice(0, start) + newline + `PrivateDependencies: ${JSON.stringify(next)},` + text.slice(start);
	}
	return text.slice(0, selected.getStart(source)) + JSON.stringify(next) + text.slice(selected.end);
}
