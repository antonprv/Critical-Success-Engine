// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { BoxGeometry, Mesh, MeshLambertNodeMaterial } from "three/webgpu";
import type { Camera, RenderTarget, Scene } from "three/webgpu";
import { CsRenderer, CsScene, type RendererLike } from "../Source/Index";

it(
	"warms a caster in an isolated shadow context and restores the live target "
		+ "before awaiting",
	async () => {
		let target: RenderTarget | null = null;
		let finish!: () => void;
		const calls: Array<{ scene: Scene; target: RenderTarget | null; }> = [];
		const three = {
			init: async () => undefined,
			setPixelRatio: () => undefined, setSize: () => undefined,
			render: () => undefined, dispose: () => undefined,
			shadowMap: { enabled: false },
			info: { render: { drawCalls: 0, triangles: 0 } }, backend: {},
			getRenderTarget: () => target,
			setRenderTarget: (
				value: RenderTarget | null,
			) => ( target = value ),
			compileAsync: vi.fn(
				async (
					_object: unknown,
					_camera: unknown,
					scene: unknown,
				) => {
					calls.push( { scene: scene as Scene, target } );
					if ( calls.length === 2 ) {
						await new Promise<void>(
							( resolve ) => ( finish = resolve ),
						);
					}
				},
			),
		} satisfies RendererLike & {
			getRenderTarget(): RenderTarget | null;
			setRenderTarget( value: RenderTarget | null ): void;
		};
		const renderer = await CsRenderer.Create(
			{ getContext: () => ( {} ) } as unknown as OffscreenCanvas,
			{ Backend: "webgl2", Make: () => three },
		);
		const scene = new CsScene();
		const caster = new Mesh(
			new BoxGeometry(),
			new MeshLambertNodeMaterial(),
		);

		scene.Lights.SetShadows( { Cascades: 1 } );
		caster.castShadow = true;
		scene.Scene.add( caster );
		const warming = renderer.Compile( caster, scene );

		await vi.waitFor( () => expect( calls ).toHaveLength( 2 ) );
		expect( scene.Scene.overrideMaterial ).toBeNull();
		expect( caster.parent ).toBe( scene.Scene );
		expect( target ).toBeNull();
		expect( calls[1]!.scene ).not.toBe( scene.Scene );
		expect( calls[1]!.scene.overrideMaterial )
			.toHaveProperty( "isShadowPassMaterial", true );
		expect( calls[1]!.target ).toMatchObject( { width: 1, height: 1 } );
		const camera = three.compileAsync.mock.calls[1]![1] as Camera;

		expect( camera ).toHaveProperty( "isOrthographicCamera", true );
		finish();
		await warming;
		const freed = vi.fn();

		calls[1]!.target!.addEventListener( "dispose", freed );
		await renderer.Compile( caster, scene );
		expect( calls[3]!.target ).toBe( calls[1]!.target );
		three.compileAsync.mockResolvedValueOnce( undefined )
			.mockRejectedValueOnce( new Error( "temporary shadow failure" ) );
		await expect( renderer.Compile( caster, scene ) )
			.rejects.toThrow( "temporary shadow failure" );
		expect( target ).toBeNull();
		expect( scene.Scene.overrideMaterial ).toBeNull();
		await renderer.Compile( caster, scene );
		renderer.Dispose();
		expect( freed ).toHaveBeenCalledOnce();
	},
);
