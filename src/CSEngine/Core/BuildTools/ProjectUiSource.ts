// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function ProjectUiSource( directory: string, manifestPath: string ) {
	const manifestFile = join( directory, manifestPath );
	const manifest = existsSync( manifestFile )
		? ( JSON.parse( readFileSync( manifestFile, "utf8" ) ) as {
			Documents?: {
				Id: string; Path: string; Script?: string;
			}[];
		} )
		: {};
	const documents = ( manifest.Documents
		?? [] ).map(
		( d ) => ( {
			Id: d.Id, Path: d.Path, Script: d.Script ?? "",
		} ),
	);
	const loaders = documents.map(
		( d ) => (
			`  ${
				JSON.stringify( d.Path )
			}: () => import(${
				JSON.stringify( `${ join( dirname( manifestFile ), d.Path )

				}?raw` )
			})`
		),
	);

	return {
		Manifest: "export const UiManifest "
			+ `= ${ JSON.stringify(
				{ FileVersion: 1, Documents: documents }, null, 2,
			) };`,
		Loaders: [
			`const UiDocuments = {\n${ loaders.join( ",\n" ) }\n};`,
			"export function LoadUiDocument(path) {",
			"  const load = UiDocuments[path];",
			"  if (!load) return Promise.reject(new Error("
				+ "`The project has no UI "
				+ "document file \"${path}\"`));",
			"  return load().then((module) => module.default);",
			"}",
		],
	};
}
