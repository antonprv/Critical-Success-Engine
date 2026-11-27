// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	ETableAccess,
	IsKey,
	PluralCategories,
	ETableSeverity,
	CSTableDocument,
	type FTableDiagnostic,
	type FPluralCategory,
} from "./Format.ts";
import { Arguments, HasStrayBrace } from "./Values.ts";

/**
 * A project's tables: `UiNames.cstables` is the base language of the table
 * UiNames, `UiNames.en.cstables` its English, `UiNames.pl.cstables` its
 * Polish... The language is in the name, so a new file adds a language without
 * code.
 */

export const TableExtension = ".cstables";

const LanguageCode = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export interface FTableName {
	Table: string;
	/** null: the base language. */
	Language: string | null;
}

/**
 * The table and language of a file name ("UiNames.en.cstables"); null when it
 * isn't a table's.
 */
export function ParseTableName( fileName: string ): FTableName | null {
	if ( !fileName.toLowerCase().endsWith( TableExtension ) ) {
		return null;
	}
	const stem = fileName.slice( 0, -TableExtension.length );
	const dot = stem.indexOf( "." );

	return dot < 0
		? { Table: stem, Language: null }
		: { Table: stem.slice( 0, dot ), Language: stem.slice( dot + 1 ) };
}

export function TableFileName(
	table: string,
	language: string | null,
): string {
	return language === null
		? `${ table }${ TableExtension }`
		: `${ table }.${ language }${ TableExtension }`;
}

export interface FTableSource {
	/** The file's path (relative to the project), for messages. */
	File: string;
	Text: string;
}

export interface FLanguageTable {
	File: string;
	Document: CSTableDocument;
}

export interface FTableGroup {
	Name: string;
	Base: FLanguageTable;
	/** The translations, by language code. */
	Languages: Map<string, FLanguageTable>;
	Access: ETableAccess
}

export interface FTables {
	BaseLanguage: string;
	Groups: FTableGroup[];
	Diagnostics: FTableDiagnostic[];
}

const Problem = (
	severity: ETableSeverity,
	code: string,
	file: string,
	line: number,
	message: string,
): FTableDiagnostic => ( {
	Severity: severity,
	Code: code,
	Message: message,
	File: file,
	Line: line,
} );

/**
 * Reads the tables, groups each with its languages, checks them all (see
 * Check).
 */
export function ReadTables(
	sources: readonly FTableSource[],
	baseLanguage: string,
): FTables {
	const diagnostics: FTableDiagnostic[] = [];
	const groups = new Map<
		string,
		{ Base?: FLanguageTable; Languages: Map<string, FLanguageTable>; }
	>();

	for ( const source of sources ) {
		const fileName = source.File.slice(
			source.File.replace( /\\/g, "/" ).lastIndexOf( "/" ) + 1,
		);
		const name = ParseTableName( fileName );

		if ( !name ) {
			continue;
		}
		if ( !IsKey( name.Table ) ) {
			diagnostics.push(
				Problem(
					ETableSeverity.Error,
					"CST030",
					source.File,
					0,
					`"${ name.Table }" is not a table name: a letter or _, `
						+ "then letters, digits or _",
				),
			);
			continue;
		}
		if ( name.Language !== null && !LanguageCode.test( name.Language ) ) {
			diagnostics.push(
				Problem(
					ETableSeverity.Error,
					"CST034",
					source.File,
					0,
					`"${ name.Language }" is not a language code ("en", `
						+ "\"pt-BR\"...)",
				),
			);
			continue;
		}
		const document = CSTableDocument.Parse( source.Text, source.File );

		diagnostics.push( ...document.Problems );
		const group = groups.get( name.Table )
			?? { Languages: new Map<string, FLanguageTable>() };

		groups.set( name.Table, group );
		const table = { File: source.File, Document: document };
		const taken = name.Language === null
			? group.Base
			: group.Languages.get( name.Language );

		if ( taken ) {
			diagnostics.push(
				Problem(
					ETableSeverity.Error,
					"CST031",
					source.File,
					0,
					`${ TableFileName( name.Table, name.Language ) } is there `
						+ `twice (also ${ taken.File })`,
				),
			);
			continue;
		}
		if ( name.Language === null ) {
			group.Base = table;
		}
		else {
			group.Languages.set( name.Language, table );
		}
	}
	const result: FTableGroup[] = [];

	for ( const [ name, group ] of groups ) {
		if ( !group.Base ) {
			for ( const table of group.Languages.values() ) {
				diagnostics.push(
					Problem(
						ETableSeverity.Error,
						"CST032",
						table.File,
						0,
						`There is no ${ TableFileName( name, null ) } (the `
							+ "base language) for this translation",
					),
				);
			}
			continue;
		}
		result.push(
			{
				Name: name,
				Base: group.Base,
				Languages: group.Languages,
				Access: group.Base.Document.Access,
			},
		);
	}
	result.sort( ( a, b ) => ( a.Name < b.Name ? -1 : 1 ) );
	for ( const group of result ) {
		diagnostics.push( ...Check( group ) );
	}
	diagnostics.push( ...Collisions( result ) );
	return {
		BaseLanguage: baseLanguage,
		Groups: result,
		Diagnostics: diagnostics,
	};
}

/** A key's forms in a table: its value, or its plural forms. */
interface FKeyForms {
	Line: number;
	Plural: boolean;
	Values: Map<FPluralCategory | null, string>;
}

function Forms( table: FLanguageTable, diagnostics: FTableDiagnostic[] ): Map<
	string,
	FKeyForms
> {
	const forms = new Map<string, FKeyForms>();

	for ( const entry of table.Document.Entries ) {
		const key = forms.get( entry.Key )
			?? {
				Line: entry.Line,
				Plural: entry.Plural !== null,
				Values: new Map(),
			};

		forms.set( entry.Key, key );
		if ( key.Values.has( entry.Plural ) ) {
			const form = entry.Plural ? `[${ entry.Plural }]` : "";

			diagnostics.push(
				Problem(
					ETableSeverity.Error,
					"CST010",
					table.File,
					entry.Line,
					`${ entry.Key }${ form } is there twice`,
				),
			);
			continue;
		}
		if ( ( entry.Plural !== null ) !== key.Plural ) {
			diagnostics.push(
				Problem(
					ETableSeverity.Error,
					"CST014",
					table.File,
					entry.Line,
					`${ entry.Key } is both a plain key and a plural one`,
				),
			);
			continue;
		}
		key.Values.set( entry.Plural, entry.Value );
		if ( entry.Value.trim() === "" ) {
			diagnostics.push(
				Problem(
					ETableSeverity.Warning,
					"CST012",
					table.File,
					entry.Line,
					`${ entry.Key } is empty`,
				),
			);
		}
		if ( HasStrayBrace( entry.Value ) ) {
			diagnostics.push(
				Problem(
					ETableSeverity.Warning,
					"CST011",
					table.File,
					entry.Line,
					`${ entry.Key } has a brace that opens no argument (write `
						+ "\\{ or \\} for a brace)",
				),
			);
		}
	}
	for ( const [ key, form ] of forms ) {
		if ( form.Plural
			&& !form.Values.has( "other" ) ) {
			diagnostics.push(
				Problem(
					ETableSeverity.Error,
					"CST013",
					table.File,
					form.Line,
					`${ key } has plural forms but no ${ key }[other]`,
				),
			);
		}
	}
	return forms;
}

const ArgumentsOf = ( form: FKeyForms ): string => (
	[ ...new Set( [ ...form.Values.values() ].flatMap( Arguments ) ) ].sort()
		.join( ", " )
);

/**
 * One table's problems: duplicates, empty values, stray braces, plural keys
 * without `other`; and for each language, keys missing against the base (or not
 * in it), and arguments that differ from the base's.
 */
export function Check( group: FTableGroup ): FTableDiagnostic[] {
	const diagnostics: FTableDiagnostic[] = [];
	const base = Forms( group.Base, diagnostics );

	for ( const [ language, table ] of group.Languages ) {
		const forms = Forms( table, diagnostics );

		for ( const [ key, form ] of base ) {
			const translated = forms.get( key );

			if ( !translated ) {
				diagnostics.push(
					Problem(
						ETableSeverity.Warning,
						"CST020",
						table.File,
						0,
						`${ key } is not translated into ${ language }`,
					),
				);
				continue;
			}
			if ( translated.Plural !== form.Plural ) {
				diagnostics.push(
					Problem(
						ETableSeverity.Warning,
						"CST023",
						table.File,
						translated.Line,
						`${ key } is ${ form.Plural ? "" : "not " }plural in `
							+ "the base language",
					),
				);
				continue;
			}
			if ( ArgumentsOf( translated ) !== ArgumentsOf( form ) ) {
				diagnostics.push(
					Problem(
						ETableSeverity.Warning,
						"CST022",
						table.File,
						translated.Line,
						`${ key } takes {${ ArgumentsOf( translated ) }} here `
							+ `but {${ ArgumentsOf( form ) }} in the base `
							+ "language",
					),
				);
			}
		}
		for ( const [ key, form ] of forms ) {
			if ( !base.has( key ) ) {
				diagnostics.push(
					Problem(
						ETableSeverity.Warning,
						"CST021",
						table.File,
						form.Line,
						`${ key } is not in the base language: it is never `
							+ "used",
					),
				);
			}
		}
	}
	return diagnostics;
}

/**
 * Keys two tables share: each keeps its own access (`CSTables.UiNames.Key`),
 * neither gets the short one (`CSTables.Key`).
 */
export function SharedKeys( groups: readonly FTableGroup[] ): Set<string> {
	const seen = new Map<string, number>();

	for ( const group of groups ) {
		if ( group.Access === ETableAccess.None ) {
			continue;
		}
		for ( const key of group.Base.Document.Keys ) {
			seen.set(
				key,
				( seen.get( key ) ?? 0 ) + 1,
			);
		}
	}
	return new Set(
		[ ...seen ].filter( ( [ , count ] ) => count > 1 )
			.map( ( [ key ] ) => key ),
	);
}

function Collisions( groups: readonly FTableGroup[] ): FTableDiagnostic[] {
	const shared = SharedKeys( groups );
	const tables = new Set( groups.map( ( group ) => group.Name ) );
	const out: FTableDiagnostic[] = [];

	for ( const group of groups ) {
		if ( group.Access === ETableAccess.None ) {
			continue;
		}
		for ( const key of group.Base.Document.Keys ) {
			const line = group.Base.Document.Entries.find(
				( entry ) => entry.Key === key,
			)!.Line;

			if ( shared.has( key ) ) {
				out.push(
					Problem(
						ETableSeverity.Warning,
						"CST033",
						group.Base.File,
						line,
						`${ key } is in several tables: reach it as `
						+ `CSTables.${ group.Name }.${ key }`,
					),
				);
			}
			else if ( tables.has( key ) ) {
				out.push(
					Problem(
						ETableSeverity.Warning,
						"CST035",
						group.Base.File,
						line,
						`${ key } is also a table's name: reach it as `
						+ `CSTables.${ group.Name }.${ key }`,
					),
				);
			}
		}
	}
	return out;
}

/**
 * A translation as the runtime keeps it: the text, the plural forms, or null
 * (not translated: the base language's).
 */
export type FCompiledValue = string
	| Partial<Record<FPluralCategory, string>>
	| null;

export interface FCompiledKey {
	Table: string;
	Key: string;
	Arguments: string[];
	Plural: boolean;
	Access: ETableAccess
}

/**
 * Everything the runtime and the generated code need: the keys (by id, their
 * index) and every language's values.
 */
export interface FCompiledTables {
	BaseLanguage: string;
	Languages: string[];
	Keys: FCompiledKey[];
	Values: Record<string, FCompiledValue[]>;
}

/**
 * The tables as data: one id per key of every base table, a list of values per
 * language, in the order of the ids.
 */
export function Compile( tables: FTables ): FCompiledTables {
	const languages = [
		tables.BaseLanguage,
		...new Set(
			tables.Groups.flatMap( ( group ) => [ ...group.Languages.keys() ] ),
		),
	].filter( ( language, index, all ) => all.indexOf( language ) === index );
	const keys: FCompiledKey[] = [];
	const values: Record<string, FCompiledValue[]> = Object.fromEntries(
		languages.map( ( language ) => [ language, [] ] ),
	);
	const ValueOf = (
		table: FLanguageTable | undefined,
		key: string,
		plural: boolean,
	): FCompiledValue => {
		const entries = table?.Document.Entries.filter(
			( entry ) => entry.Key === key,
		) ?? [];

		if ( entries.length === 0
			|| ( entries[0]!.Plural !== null ) !== plural ) {
			return null;
		}
		if ( !plural ) {
			return entries[0]!.Value;
		}
		const forms: Partial<Record<FPluralCategory, string>> = {};

		for ( const category of PluralCategories ) {
			const entry = entries.find( ( e ) => e.Plural === category );

			if ( entry ) {
				forms[category] = entry.Value;
			}
		}
		return forms;
	};

	for ( const group of tables.Groups ) {
		for ( const key of group.Base.Document.Keys ) {
			const entries = group.Base.Document.Entries.filter(
				( entry ) => entry.Key === key,
			);
			const plural = entries[0]!.Plural !== null;

			keys.push(
				{
					Table: group.Name,
					Key: key,
					Arguments: [
						...new Set(
							entries.flatMap(
								( entry ) => Arguments( entry.Value ),
							),
						),
					],
					Plural: plural,
					Access: group.Access,
				},
			);
			for ( const language of languages ) {
				const table = language === tables.BaseLanguage
					? group.Base
					: group.Languages.get( language );

				values[language]!.push( ValueOf( table, key, plural ) );
			}
		}
	}
	return {
		BaseLanguage: tables.BaseLanguage,
		Languages: languages,
		Keys: keys,
		Values: values,
	};
}

/**
 * What a build reports: how many keys, which languages miss what, what isn't
 * used.
 */
export function Report( tables: FTables, compiled: FCompiledTables ): string {
	const lines = [
		`CSTables: ${ tables.Groups.length } tables, ${ compiled.Keys.length } `
			+ `keys, languages: ${ compiled.Languages.join( ", " ) } `
			+ `(base ${ compiled.BaseLanguage })`,
	];

	for ( const language of compiled.Languages.slice( 1 ) ) {
		const missing = compiled.Values[language]!.filter(
			( value ) => value === null,
		).length;

		const total = compiled.Keys.length;

		lines.push(
			`  ${ language }: ${ total - missing }/${ total } translated`,
		);
	}
	const extra = tables.Diagnostics.filter(
		( d ) => d.Code === "CST021",
	).length;
	const errors = tables.Diagnostics.filter(
		( d ) => d.Severity === ETableSeverity.Error,
	).length;
	const warnings = tables.Diagnostics.length - errors;

	lines.push(
		`  ${ extra } unused keys, ${ errors } errors, ${ warnings } warnings`,
	);
	return lines.join( "\n" );
}

/** @deprecated Use FCompiledValue. */
export type { FCompiledValue as CompiledValue };

/** @deprecated Use FCompiledKey. */
export type { FCompiledKey as CompiledKey };

/** @deprecated Use FCompiledTables. */
export type { FCompiledTables as CompiledTables };

/** @deprecated Use FTableName. */
export type { FTableName as TableName };

/** @deprecated Use FTableSource. */
export type { FTableSource as TableSource };

/** @deprecated Use FLanguageTable. */
export type { FLanguageTable as LanguageTable };

/** @deprecated Use FTableGroup. */
export type { FTableGroup as TableGroup };

/** @deprecated Use FTables. */
export type { FTables as Tables };
