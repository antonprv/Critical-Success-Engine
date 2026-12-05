// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** One instance field the inspector may show. */
export type TInspectorListScalar = "string" | "number" | "boolean";

export interface FInspectorFieldContract {
	ListScalar?: TInspectorListScalar;
	DictionaryScalar?: TInspectorListScalar;
	SourceEmptyDictionary?: true;
	Name: string;
	Declared: string;
	Editable: boolean;
	SourceDefault?: string | number | boolean | null | [];
	ExposeAlias?: string;
}

export interface FInspectorContractProblem {
	Field: string;
	Message: string;
}

export interface FInspectorFieldScan {
	Fields: FInspectorFieldContract[];
	Problems: FInspectorContractProblem[];
}

const Skip = new Set(["Entity", "Engine", "_awoken", "_started"]);

/**
 * Instance fields marked Expose are visible. Public exposed fields are editable.
 */
export function FieldsFromTypeScript(
	source: string,
	compilerFields?: readonly string[],
	exposedFields?: readonly { Name: string; ExposedName?: string }[],
): FInspectorFieldScan {
	let collectionType: string | undefined;
	const recognized = new Set(compilerFields ?? []);
	const exposedNames = exposedFields ? new Set<string>() : undefined;
	const exposedAliases = new Map<string, string>();

	for (const field of exposedFields ?? []) {
		recognized.add(field.Name);
		exposedNames?.add(field.Name);
		if (field.ExposedName) exposedAliases.set(field.Name, field.ExposedName);
	}
	return Scan(source, (line) => {
		const jsType = /^\s*\/\*\*\s*@type\s*\{([^{}]+)\}.*\*\/\s*$/.exec(line);
		if (jsType) {
			const annotation = jsType[1]!.trim();
			collectionType = /^(?:(?:string|number|boolean)\s*\[\s*\]|Array\s*<\s*(?:string|number|boolean)\s*>|Record\s*<\s*string\s*,\s*(?:string|number|boolean)\s*>)$/.test(annotation)
				? annotation : undefined;
		}
		const type = collectionType;
		if (line.trim() && !/^\s*(?:\/\/|\/\*|\*)/.test(line)) collectionType = undefined;
		const named = /@ExposeAs\(\s*["']([^"']+)["']\s*\)/.exec(line);
		if (named) return { Kind: "alias", Name: named[1]! };
		if (/@Expose\b/.test(line)) return { Kind: "expose" };
		const field = /^(public|private|protected)\s+(static\s+)?(?:readonly\s+)?(?:#)?([A-Za-z_][A-Za-z0-9_]*)\b(.*)/.exec(line.trim());
		const bare = /^([$_\p{ID_Start}][$\p{ID_Continue}\u200C\u200D]*)\s*([:=;].*)$/u.exec(line.trim());
		if (!field && !(bare && (recognized.has(bare[1]!) || type))) {
			return line.trim().startsWith("@") ? { Kind: "other" } : { Kind: "none" };
		}
		const rest = field?.[4] ?? bare?.[2] ?? "";
		const annotation = !field && type ? `:${type} ${rest}` : rest;
		return {
			Kind: "field",
			Access: (field?.[1] ?? "public") as "public" | "private" | "protected",
			Static: Boolean(field?.[2]),
			Hash: line.includes("#"),
			Name: field?.[3] ?? bare![1]!,
			Call: !rest.trimStart().startsWith(":") && rest.split("=")[0]!.includes("("),
			ListScalar: /^:\s*(?:(string|number|boolean)\s*\[\s*\]|Array\s*<\s*(string|number|boolean)\s*>)\s*(?=[=;]|$)/.exec(annotation.trimStart())?.slice(1).find(Boolean) as TInspectorListScalar | undefined,
			DictionaryScalar: /^:\s*Record\s*<\s*string\s*,\s*(string|number|boolean)\s*>\s*(?=[=;]|$)/.exec(annotation.trimStart())?.[1] as TInspectorListScalar | undefined,
			SourceEmptyDictionary: /^[^=]*=\s*\{\s*\}\s*;?\s*$/.test(rest) ? true : undefined,
			SourceDefault: ReadSourceDefault(rest),
		};
	}, {
		authoritative: exposedFields !== undefined,
		...(exposedNames ? { exposedNames } : {}),
		exposedAliases,
	});
}

/** Removes one leading decorator, including a call or a parenthesized name. */
function WithoutDecorator(line: string): string {
	return line.replace(
		/^[ \t]*@(?:[A-Za-z_$.][\w$.]*|\([^)\n]*\))(?:[ \t]*\([^)\n]*\))?/,
		"",
	).trimStart();
}

/** The C# twin of {@link FieldsFromTypeScript}, with [Expose] and [ExposeAs]. */
export function FieldsFromCSharp(source: string): FInspectorFieldScan {
	return Scan(source, (line) => {
		const named = /\[ExposeAs\(\s*"([^"]+)"\s*\)\]/.exec(line);
		if (named) return { Kind: "alias", Name: named[1]! };
		if (/\[Expose\]/.test(line)) return { Kind: "expose" };
		const field = /^(public|private|protected)\s+(static\s+)?(?:readonly\s+)?(?:[\w.]+\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(=|;|\()/.exec(line.trim());
		if (!field) return line.trim().startsWith("[") ? { Kind: "other" } : { Kind: "none" };
		return {
			Kind: "field",
			Access: field[1] as "public" | "private" | "protected",
			Static: Boolean(field[2]),
			Hash: false,
			Name: field[3]!,
			Call: field[4] === "(",
		};
	});
}

function ReadSourceDefault(rest: string): FInspectorFieldContract["SourceDefault"] {
	if (/^[^=]*=\s*\[\s*\]\s*;?\s*$/.test(rest)) return [];
	const literal = /^[^=]*=\s*("(?:[^"\\]|\\.)*"|true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*;?\s*$/.exec(rest);
	if (!literal) return undefined;
	try {
		const value = JSON.parse(literal[1]!);
		return typeof value === "number" && !Number.isFinite(value) ? undefined : value;
	} catch {
		return undefined;
	}
}

type FInspectorScanMark = { Kind: "alias"; Name: string; } | { Kind: "expose"; } | { Kind: "other"; } | { Kind: "none"; } | {
	Kind: "field"; Access: "public" | "private" | "protected"; Static: boolean; Hash: boolean; Name: string; Call: boolean;
	SourceDefault?: FInspectorFieldContract["SourceDefault"];
	ListScalar?: TInspectorListScalar | undefined;
	DictionaryScalar?: TInspectorListScalar | undefined;
	SourceEmptyDictionary?: true | undefined;
};

function Scan(
	source: string,
	read: (line: string) => FInspectorScanMark,
	exposure?: {
		authoritative: boolean;
		exposedNames?: Set<string>;
		exposedAliases: Map<string, string>;
	},
): FInspectorFieldScan {
	const fields: FInspectorFieldContract[] = [];
	let expose = false;
	let alias = "";
	const declarations = source.replace(/(^[ \t]*(?:(?:\/\/\s*)?@Expose(?:As\([^\n]*?\))?|\[Expose(?:As\([^\n]*?\))?\]))[ \t]+(?=(?:public|private|protected)\b)/gm, "$1\n");
	for (const line of declarations.split(/\r?\n/)) {
		const comment = /^\s*\/\//.test(line);
		let visible = line;

		if (exposure?.authoritative && !comment) {
			let next = WithoutDecorator(visible);

			while (next !== visible) {
				visible = next;
				next = WithoutDecorator(visible);
			}
		}
		const mark = read(visible);
		if ((mark.Kind === "alias" || mark.Kind === "expose")
			&& exposure?.authoritative && !comment) continue;
		if (mark.Kind === "alias") { alias = mark.Name; expose = true; continue; }
		if (mark.Kind === "expose") { expose = true; continue; }
		if (mark.Kind !== "field") continue;
		const listed = exposure?.exposedNames?.has(mark.Name) === true;
		const keep = !mark.Static && !mark.Hash && !mark.Call && !Skip.has(mark.Name)
			&& (expose || listed);
		const exposedName = listed ? exposure?.exposedAliases.get(mark.Name) : undefined;
		const fieldAlias = exposedName || alias;
		if (keep) fields.push({
			Name: fieldAlias || mark.Name, Declared: mark.Name, Editable: mark.Access === "public",
			...(fieldAlias ? { ExposeAlias: fieldAlias } : {}),
			...(mark.DictionaryScalar ? { DictionaryScalar: mark.DictionaryScalar,
				...(mark.SourceEmptyDictionary ? { SourceEmptyDictionary: true as const } : {}),
			} : {}),
			...(mark.ListScalar ? { ListScalar: mark.ListScalar } : {}),
			...(mark.SourceDefault !== undefined ? { SourceDefault: mark.SourceDefault } : {}),
		});
		expose = false;
		alias = "";
	}
	return { Fields: fields, Problems: [] };
}

export type FInspectorJsonValue = null | boolean | number | string | FInspectorJsonValue[] | { [key: string]: FInspectorJsonValue; };

/**
 * Copies a JSON-like value. A cycle is a problem on that field and is not
 * walked further. Objects, arrays and dictionaries nest without a depth cap.
 */
export function IsDictionaryKey(key: string): boolean {
	return key.length > 0 && key.length <= 512 && key.trim() === key
		&& !/[\/\u0000-\u001f\u007f]/.test(key)
		&& key !== "__proto__" && key !== "constructor" && key !== "prototype";
}

export function CopyValue(value: unknown, path = ""): { Value?: FInspectorJsonValue; Problem?: FInspectorContractProblem; } {
	const seen = new WeakSet<object>();
	const walk = (current: unknown, at: string): { Value?: FInspectorJsonValue; Problem?: FInspectorContractProblem; } => {
		if (current === null || typeof current === "boolean" || typeof current === "number" || typeof current === "string") {
			return { Value: current };
		}
		if (typeof current !== "object") return { Problem: { Field: at, Message: "This value cannot be stored." } };
		if (seen.has(current)) return { Problem: { Field: at || "(root)", Message: "This value refers to itself." } };
		seen.add(current);
		if (Array.isArray(current)) {
			const copy: FInspectorJsonValue[] = [];
			for (let index = 0; index < current.length; index++) {
				const item = walk(current[index], `${at}[${index}]`);
				if (item.Problem) return item;
				copy.push(item.Value!);
			}
			return { Value: copy };
		}
		const copy: { [key: string]: FInspectorJsonValue; } = {};
		for (const [key, item] of Object.entries(current)) {
			const next = walk(item, at ? `${at}.${key}` : key);
			if (next.Problem) return next;
			copy[key] = next.Value!;
		}
		return { Value: copy };
	};
	return walk(value, path);
}

/** @deprecated Use FInspectorFieldContract. */
export type { FInspectorFieldContract as FieldContract };

/** @deprecated Use FInspectorContractProblem. */
export type { FInspectorContractProblem as ContractProblem };

/** @deprecated Use FInspectorFieldScan. */
export type { FInspectorFieldScan as FieldScan };

/** @deprecated Use FInspectorJsonValue. */
export type { FInspectorJsonValue as Json };
