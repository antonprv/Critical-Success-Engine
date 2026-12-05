// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** One method whose body is the only change between two saved copies. */
export interface FSavedMethodEdit {
	componentName: string;
	methodName: string;
	body: string;
}

interface FMethodSpan {
	componentName: string;
	methodName: string;
	body: string;
	unsupported: boolean;
}

interface FMethodScan {
	skeleton: string;
	methods: FMethodSpan[];
}

const Identifier = /^[A-Za-z_$][\w$]*$/u;
const Reserved = new Set([
	"if", "for", "while", "switch", "catch", "do", "else", "try", "with",
]);
const AllowedModifier = new Set([
	"public", "private", "protected", "override", "async", "readonly", "declare",
]);
const UnsupportedModifier = new Set(["static", "get", "set", "abstract"]);

/**
 * Returns the single changed method body, or null when the edit is not one
 * ordinary method body. Constructors, accessors and static methods stay out.
 */
export function DescribeSavedMethodBody(
	before: string,
	after: string,
): FSavedMethodEdit | null {
	if (before === after) return null;
	const previous = ScanMethods(before);
	const next = ScanMethods(after);
	if (!previous || !next) return null;
	if (previous.skeleton !== next.skeleton) {
		return null;
	}
	let found: FSavedMethodEdit | null = null;
	for (let index = 0; index < previous.methods.length; index++) {
		const left = previous.methods[index]!;
		const right = next.methods[index]!;
		if (left.body === right.body) continue;
		if (left.unsupported || right.unsupported || found) return null;
		found = {
			componentName: right.componentName,
			methodName: right.methodName,
			body: right.body,
		};
	}
	return found;
}

/** A Play save is one method body, a deferred structural edit, or no behavior change. */
export type FSavedPlayChange =
	| { kind: "method"; componentName: string; methodName: string; body: string }
	| { kind: "deferred" }
	| { kind: "unchanged" };

/** Classifies a saved TS/JS copy. Structural edits stay deferred. */
export function DescribeSavedPlayChange(before: string, after: string): FSavedPlayChange {
	if (before === after) return { kind: "unchanged" };
	const edit = DescribeSavedMethodBody(before, after);
	if (edit) {
		return {
			kind: "method",
			componentName: edit.componentName,
			methodName: edit.methodName,
			body: edit.body,
		};
	}
	if (CommentOnlyChange(before, after)) return { kind: "unchanged" };
	return { kind: "deferred" };
}

function CommentOnlyChange(before: string, after: string): boolean {
	const left = VisibleSource(before);
	if (left === null) return false;
	const right = VisibleSource(after);
	if (right === null) return false;
	return left === right;
}

/** Source with comments removed. Strings stay visible. Null when a literal is open. */
function VisibleSource(source: string): string | null {
	let index = 0;
	let visible = "";
	while (index < source.length) {
		const ch = source[index]!;
		const next = source[index + 1];
		if (ch === "/" && next === "/") {
			index += 2;
			while (index < source.length && source[index] !== "\n") index++;
			continue;
		}
		if (ch === "/" && next === "*") {
			index += 2;
			while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index++;
			if (index >= source.length) return null;
			index += 2;
			continue;
		}
		if (ch === "'" || ch === "\"" || ch === "`") {
			const quote = ch;
			const start = index;
			index++;
			let closed = false;
			while (index < source.length) {
				if (source[index] === "\\") {
					index += 2;
					continue;
				}
				if (quote !== "`" && source[index] === "\n") return null;
				if (source[index] === quote) {
					index++;
					closed = true;
					break;
				}
				index++;
			}
			if (!closed) return null;
			visible += source.slice(start, index);
			continue;
		}
		visible += ch;
		index++;
	}
	return visible.replace(/\s+/gu, "");
}

function ScanMethods(source: string): FMethodScan | null {
	const masked = MaskSource(source);
	if (masked === null) return null;
	const methods: FMethodSpan[] = [];
	let skeleton = "";
	let segment = 0;
	let index = 0;
	while (index < masked.length) {
		if (!IsClassAt(masked, index)) {
			index++;
			continue;
		}
		const named = ReadClassName(masked, index);
		const open = named ? FindClassOpen(masked, named.end) : null;
		if (!named || open === null) {
			index++;
			continue;
		}
		const body = ScanClassBody(source, masked, open + 1, named.name);
		if (!body) return null;
		skeleton += source.slice(segment, open + 1) + body.skeleton;
		methods.push(...body.methods);
		index = body.end;
		segment = index;
	}
	skeleton += source.slice(segment);
	return { skeleton, methods };
}

function ScanClassBody(
	source: string,
	masked: string,
	start: number,
	className: string,
): { skeleton: string; methods: FMethodSpan[]; end: number } | null {
	const methods: FMethodSpan[] = [];
	let skeleton = "";
	let depth = 1;
	let memberStart = start;
	let index = start;
	while (index < masked.length && depth > 0) {
		const ch = masked[index]!;
		if (ch === "{") {
			const header = depth === 1 ? masked.slice(memberStart, index) : "";
			const method = depth === 1 ? ReadMethodHeader(header) : null;
			if (method) {
				const close = MatchDelimiter(masked, index, "{", "}");
				if (close === null) return null;
				methods.push({
					componentName: className,
					methodName: method.name,
					unsupported: method.unsupported,
					body: source.slice(index + 1, close),
				});
				skeleton += source.slice(memberStart, index + 1);
				skeleton += source[close]!;
				index = close + 1;
				memberStart = index;
				continue;
			}
			depth++;
			index++;
			continue;
		}
		if (ch === "}") {
			depth--;
			if (depth === 0) {
				skeleton += source.slice(memberStart, index + 1);
				return { skeleton, methods, end: index + 1 };
			}
			index++;
			continue;
		}
		index++;
	}
	return null;
}

function ReadMethodHeader(
	header: string,
): { name: string; unsupported: boolean } | null {
	const found = MatchMethodHeader(header);
	if (!found || Reserved.has(found.name)) return null;
	const prefix = ModifiersBefore(header, found.nameAt);
	if (prefix === null) return null;
	const words = prefix.length === 0 ? [] : prefix.split(/\s+/u);
	let unsupported = found.name === "constructor";
	for (const word of words) {
		if (UnsupportedModifier.has(word)) unsupported = true;
	}
	return { name: found.name, unsupported };
}

function MatchMethodHeader(
	header: string,
): { name: string; nameAt: number } | null {
	let index = header.length;
	const skipSpace = (): void => {
		while (index > 0 && /\s/u.test(header[index - 1]!)) index--;
	};
	skipSpace();
	if (index === 0) return null;
	if (header[index - 1] !== ")") {
		let nest = 0;
		let colon = -1;
		for (let cursor = index - 1; cursor >= 0; cursor--) {
			const ch = header[cursor]!;
			if (ch === ">" || ch === ")" || ch === "]") nest++;
			else if (ch === "<" || ch === "(" || ch === "[") {
				if (nest === 0) return null;
				nest--;
			} else if (ch === ":" && nest === 0) {
				colon = cursor;
				break;
			} else if (nest === 0 && !/[\w$?.|&\s]/u.test(ch)) return null;
		}
		if (colon < 0) return null;
		index = colon;
		skipSpace();
	}
	if (index === 0 || header[index - 1] !== ")") return null;
	const close = MatchDelimiter(header, index - 1, ")", "(");
	if (close === null) return null;
	index = close;
	skipSpace();
	if (index > 0 && header[index - 1] === ">") {
		const open = MatchDelimiter(header, index - 1, ">", "<");
		if (open === null) return null;
		index = open;
		skipSpace();
	}
	const nameEnd = index;
	while (index > 0 && /[\w$]/u.test(header[index - 1]!)) index--;
	const name = header.slice(index, nameEnd);
	if (!Identifier.test(name)) return null;
	return { name, nameAt: index };
}

function ModifiersBefore(header: string, nameAt: number): string | null {
	let index = nameAt;
	const words: string[] = [];
	while (index > 0) {
		while (index > 0 && /\s/u.test(header[index - 1]!)) index--;
		if (index > 0 && header[index - 1] === ")") {
			const open = MatchDelimiter(header, index - 1, ")", "(");
			if (open === null) return null;
			index = open;
			while (index > 0 && /\s/u.test(header[index - 1]!)) index--;
			while (index > 0 && /[\w$.]/u.test(header[index - 1]!)) index--;
			if (header[index - 1] !== "@") return null;
			index--;
			continue;
		}
		const end = index;
		while (index > 0 && /[\w$]/u.test(header[index - 1]!)) index--;
		const word = header.slice(index, end);
		if (!AllowedModifier.has(word) && !UnsupportedModifier.has(word)) break;
		words.unshift(word);
	}
	return words.join(" ");
}

function IsClassAt(masked: string, index: number): boolean {
	if (!masked.startsWith("class", index)) return false;
	const before = index === 0 ? "" : masked[index - 1]!;
	const after = masked[index + 5] ?? "";
	return !/[\w$]/u.test(before) && !/[\w$]/u.test(after);
}

function ReadClassName(
	masked: string,
	index: number,
): { name: string; end: number } | null {
	let cursor = index + 5;
	while (cursor < masked.length && /\s/u.test(masked[cursor]!)) cursor++;
	const start = cursor;
	while (cursor < masked.length && /[\w$]/u.test(masked[cursor]!)) cursor++;
	const name = masked.slice(start, cursor);
	if (!Identifier.test(name)) return null;
	return { name, end: cursor };
}

function FindClassOpen(masked: string, from: number): number | null {
	let angle = 0;
	for (let index = from; index < masked.length; index++) {
		const ch = masked[index]!;
		if (ch === "<") angle++;
		else if (ch === ">") angle = Math.max(0, angle - 1);
		else if (angle === 0 && ch === "{") return index;
		else if (angle === 0 && (ch === ";" || ch === "=")) return null;
	}
	return null;
}

function MatchDelimiter(
	text: string,
	from: number,
	open: string,
	close: string,
): number | null {
	const step = close === "(" || close === "<" ? -1 : 1;
	let depth = 0;
	for (let index = from; index >= 0 && index < text.length; index += step) {
		const ch = text[index]!;
		if (ch === open) depth++;
		else if (ch === close) {
			depth--;
			if (depth === 0) return index;
		}
	}
	return null;
}

function MaskSource(source: string): string | null {
	const chars = [...source];
	const end = WalkMask(chars, 0, chars.length, true);
	if (end !== chars.length) return null;
	return chars.join("");
}

function WalkMask(
	chars: string[],
	start: number,
	limit: number,
	root: boolean,
): number | null {
	let index = start;
	let depth = 0;
	while (index < limit) {
		const ch = chars[index]!;
		const next = chars[index + 1];
		if (ch === "/" && next === "/") {
			const from = index;
			index += 2;
			while (index < limit && chars[index] !== "\n") index++;
			Blank(chars, from, index);
			continue;
		}
		if (ch === "/" && next === "*") {
			const from = index;
			index += 2;
			while (index < limit && !(chars[index] === "*" && chars[index + 1] === "/")) index++;
			if (index >= limit) return null;
			index += 2;
			Blank(chars, from, index);
			continue;
		}
		if (ch === "'" || ch === "\"") {
			const quote = ch;
			const from = index;
			index++;
			while (index < limit) {
				if (chars[index] === "\\") {
					index += 2;
					continue;
				}
				if (chars[index] === "\n") return null;
				if (chars[index] === quote) {
					index++;
					break;
				}
				index++;
			}
			if (chars[index - 1] !== quote) return null;
			Blank(chars, from, index);
			continue;
		}
		if (ch === "`") {
			const done = BlankTemplate(chars, index, limit);
			if (done === null) return null;
			index = done;
			continue;
		}
		if (!root && ch === "{") {
			depth++;
			index++;
			continue;
		}
		if (!root && ch === "}") {
			if (depth === 0) return index;
			depth--;
			index++;
			continue;
		}
		index++;
	}
	return root ? index : null;
}

function BlankTemplate(
	chars: string[],
	open: number,
	limit: number,
): number | null {
	let index = open + 1;
	let literal = open;
	while (index < limit) {
		if (chars[index] === "\\") {
			index = Math.min(limit, index + 2);
			continue;
		}
		if (chars[index] === "`") {
			Blank(chars, literal, index + 1);
			return index + 1;
		}
		if (chars[index] === "$" && chars[index + 1] === "{") {
			Blank(chars, literal, index);
			const close = WalkMask(chars, index + 2, limit, false);
			if (close === null) return null;
			index = close + 1;
			literal = index;
			continue;
		}
		index++;
	}
	return null;
}

function Blank(chars: string[], from: number, to: number): void {
	for (let index = from; index < to; index++) {
		if (chars[index] !== "\n") chars[index] = " ";
	}
}
