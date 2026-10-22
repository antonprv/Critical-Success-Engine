// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test as base } from "@playwright/test";

// Each scene of the demo page, on the project's backend: drawn with no
// warning or error in the browser's console, by the backend asked for, the
// same as its reference picture (a tenth of a percent of pixels may differ).

/** The backend's part of the page's address (the project gives it). */
const test = base.extend<{ query: string; }>(
	{ query: [ "", { option: true } ] },
);

/** The backend's name as the page says it, by the project's name. */
const Drawer: Record<string, string> = {
	"webgl2": "WebGL2",
	"webgl1": "WebGL1",
	"webgl1-bare": "WebGL1",
	"webgpu": "WebGPU",
};

// (fxaa: the primitives with FXAA over them)
/**
 * Each scene, by the picture it is shown as; the lights scene twice, in
 * Forward and in Forward+ (on WebGL1 Forward always): one material, the same
 * picture.
 */
const Scenes = [
	[ "primitives", "primitives", "" ],
	[ "pbr", "pbr", "" ],
	[ "models", "models", "" ],
	[ "fxaa", "primitives&aa=fxaa", "" ],
	[ "lights", "lights&lighting=forward", "Forward" ],
	[ "lights", "lights&lighting=plus", "ForwardPlus" ],
] as const;

for ( const [ scene, shown, lighting ] of Scenes ) {
	test(
		`the ${ scene } scene draws as its picture${ lighting ? " "
			+ `(${ lighting })` : "" }`,
		async ( { page, query }, info ) => {
			const issues: string[] = [];

			page.on( "console", ( message ) => {
				if ( message.type() === "error"
					|| message.type() === "warning" ) {
					issues.push( `${ message.type() }: ${ message.text() }` );
				}
			} );
			page.on(
				"pageerror",
				( error ) => issues.push( `pageerror: ${ error.message }` ),
			);
			// bare WebGL 1.0 has no float textures: no bone or batch matrices
			test.skip(
				scene === "models" && info.project.name === "webgl1-bare",
				"no float textures",
			);
			await page.goto( `/?${ query }&scene=${ shown }` );
			if ( info.project.name === "webgpu" ) {
				test.skip(
					!await page.evaluate( async () => await (
						navigator as {
							gpu?: { requestAdapter(): Promise<unknown>; };
						}
					).gpu?.requestAdapter() !== null && "gpu" in navigator ),
					"no WebGPU adapter",
				);
			}
			await expect( page ).toHaveTitle( /^(?:CSRender|failed)/u );
			await expect( page )
				.toHaveTitle( `CSRender (${ Drawer[info.project.name] })` );
			if ( lighting ) {
				const drew = await page.evaluate(
					() => document.body.dataset["lighting"],
				);

				expect( drew )
					.toBe(
						info.project.name.startsWith( "webgl1" )
							? "Forward"
							: lighting,
					);
			}
			await expect( page ).toHaveScreenshot( `${ scene }.png`, {
				maxDiffPixelRatio: 0.001,
				threshold: 0.15,
			} );
			expect( issues ).toEqual( [] );
		},
	);
}
