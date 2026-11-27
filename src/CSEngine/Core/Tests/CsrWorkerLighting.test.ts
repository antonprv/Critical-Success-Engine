// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { DataTexture, Texture, Vector3 } from "three/webgpu";
import type { CsModels } from "@cse/render";
import { ERendMesh } from "../Source/Workers/Common/CommonEnums";
import { Init, Three } from "./CsrWorkerSceneFixture";

it(
	"wires optional baked lighting through the worker render part",
	async () => {
		const surface = new Texture();
		const probes = {
			atlas: new DataTexture(),
			field: {
				size: [1, 1, 1],
				band: 1,
				origin: new Vector3(),
				spacing: new Vector3( 1, 1, 1 ),
			},
		};
		const loadSurface = vi.fn().mockResolvedValue( surface );
		const loadProbes = vi.fn().mockResolvedValue( probes );
		vi.stubGlobal( "self", {
			location: { href: "https://example.test/game/render.js" },
			requestAnimationFrame: vi.fn(),
		} );
		vi.doMock( "virtual:cse/part/BakedLightingRender", () => ( {
			Part: { LoadProbeField: loadProbes, LoadSurface: loadSurface },
		} ) );

		try {
			const {
				Part: configured,
			} = await import( "../Source/Modules/CSRender/RenderPart" );
			const { Make } = Three();
			const {
				Scene: scene,
				Registry: registry,
			} = await configured.Create(
				Init(),
				{ Make },
			);
			const models = {} as CsModels;
			vi.spyOn( scene, "Models" ).mockResolvedValue( models );
			const source = {
				manifestUrl: "Content/hall.cselight", path: "hall.ktx2",
				expected: { solver: "raster", quality: "Preview" as const,
					hashes: {
						geometry: "",
						materials: "",
						lights: "",
						uv: "",
						settings: "",
					} },
			};
			const { signal } = new AbortController();
			const url = new URL(
				"https://example.test/game/Content/hall.cselight",
			);
			await expect( scene.LoadProbeLighting!( source, signal ) ).resolves
				.toBe( probes );
			expect( loadProbes )
				.toHaveBeenCalledExactlyOnceWith(
					models,
					url,
					source.expected,
					signal,
				);

			try {
				registry.Spawn( 1, {
					shape: ERendMesh.Triangles,
					vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
					lightmapUvs: [0, 0, 1, 0, 0, 1], lightmap: source,
				}, [0, 0, 0, 0, 0, 0, 1] );
				await scene.Csr.Compiled;
				expect( loadSurface ).toHaveBeenCalledExactlyOnceWith(
					models, url, source.expected, source.path,
					expect.any( AbortSignal ),
				);
			} finally {
				registry.Clear();
			}
		} finally {
			probes.atlas.dispose();
			vi.doUnmock( "virtual:cse/part/BakedLightingRender" );
		}
	},
);
