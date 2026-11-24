// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	AnimationClip,
	BufferGeometry,
	CompressedTexture,
	Object3D,
} from "three/webgpu";
import type { CsRenderer } from "./CsRenderer";

/** A loaded model: its node tree and its animations (spawned as copies). */
export interface CsModel {
	readonly Root: Object3D;
	readonly Animations: readonly AnimationClip[];
}

export interface CsModelsOptions {
	/**
	 * Where the decoders are served: `<Decoders>draco/` (Draco) and
	 * `<Decoders>basis/` (Basis Universal). Not given: three.js's own, next to
	 * its loaders (examples/jsm/libs), which the bundler ships as assets.
	 */
	Decoders?: string;
}

type Make = ( renderer: CsRenderer, options: CsModelsOptions ) => Loaders
	| Promise<Loaders>;

/** The part of a loader CsModels uses (tests give stand-ins). */
export interface Loaders {
	Gltf: {
		loadAsync( url: string ): Promise<
			{ scene: Object3D; animations: AnimationClip[]; }
		>;
	};
	Draco: {
		loadAsync( url: string ): Promise<BufferGeometry>;
		dispose(): void;
	};
	Ktx2: {
		loadAsync( url: string ): Promise<CompressedTexture>;
		parse(
			bytes: ArrayBuffer, ready: ( texture: CompressedTexture ) => void,
			failed: ( error: unknown ) => void,
		): void;
		dispose(): void;
	};
}

/**
 * Models and textures: glTF (with Draco and meshopt compressed geometry,
 * KTX2 textures), Draco geometry, KTX2 (Basis Universal) textures - three.js's
 * loaders, the textures transcoded to what the renderer's GPU takes.
 */
export class CsModels {
	private constructor( private readonly _loaders: Loaders ) {
	}

	/**
	 * The loaders, ready (three.js's are a chunk of their own, fetched the
	 * first time models are).
	 */
	public static async Create(
		renderer: CsRenderer,
		options: CsModelsOptions = {},
		make: Make = async ( ...args ) => (
			( await import( "./Loaders" ) ).MakeLoaders( ...args )
		),
	): Promise<CsModels> {
		return new CsModels( await make( renderer, options ) );
	}

	/** A glTF model (.gltf or .glb). */
	public async Load( url: string ): Promise<CsModel> {
		const gltf = await this._loaders.Gltf.loadAsync( url );

		return { Root: gltf.scene, Animations: gltf.animations };
	}

	/** A Draco-compressed geometry (.drc). */
	public Geometry( url: string ): Promise<BufferGeometry> {
		return this._loaders.Draco.loadAsync( url );
	}

	/** A KTX2 texture (Basis Universal or a GPU format). */
	public Texture( url: string ): Promise<CompressedTexture> {
		return this._loaders.Ktx2.loadAsync( url );
	}

	/** Parses verified bytes with the same backend configuration as glTF. */
	public get Ktx2Decoder(): Pick<Loaders["Ktx2"], "parse"> {
		return this._loaders.Ktx2;
	}

	/** Lets the decoders' workers go. */
	public Dispose(): void {
		this._loaders.Draco.dispose();
		this._loaders.Ktx2.dispose();
	}
}
