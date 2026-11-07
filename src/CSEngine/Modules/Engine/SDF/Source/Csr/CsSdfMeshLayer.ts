// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BufferAttribute,
	BufferGeometry,
	Mesh,
	MeshLambertNodeMaterial,
	type Scene,
} from "three/webgpu";
import { materialColor, normalWorld, positionWorld } from "three/tsl";
import { IsCarving, IsGlobal } from "../Edits/SdfEdit";
import { SdfDynamicEdits } from "../Edits/SdfDynamicEdits";
import type {
	MeshChunksUpdate,
	SdfChunk,
	SdfChunkSource,
} from "../Mesh/MeshChunks";
import { AllEdits, type SdfNodes } from "./SdfTsl";

/** A colour, sRGB as the engine gives colours (Babylon's Color3 is one). */
export interface Rgb {
	r: number;
	g: number;
	b: number;
}

export interface CsSdfMeshLayerOptions {
	/** Colours of material ids (sRGB); ids past the end wrap. */
	Palette?: readonly Rgb[];
	/**
	 * Chunks of the levels of detail below this cast into the sun's shadow
	 * map (all receive). Default 2: the far levels would spread the map over
	 * the whole world.
	 */
	ShadowLevels?: number;
	/**
	 * The scene's SDF shading state: the chunks a dynamic edit reaches are
	 * cut where it changes the world (on screen and in the shadow maps), the
	 * hulls draw it there (CsSdfProxies).
	 */
	Nodes?: SdfNodes;
}

/** Colours of material ids 0..7 until a game sets its own. */
export const CsDefaultPalette: readonly Rgb[] = [
	{ r: 0.55, g: 0.52, b: 0.47 },
	{ r: 0.85, g: 0.42, b: 0.25 },
	{ r: 0.3, g: 0.6, b: 0.35 },
	{ r: 0.35, g: 0.5, b: 0.85 },
	{ r: 0.9, g: 0.8, b: 0.35 },
	{ r: 0.7, g: 0.35, b: 0.75 },
	{ r: 0.9, g: 0.9, b: 0.92 },
	{ r: 0.2, g: 0.2, b: 0.22 },
];

/**
 * The mesh tier on CSRender (sdf-design.md 22.3): one mesh per chunk,
 * coloured per vertex by its material and its baked occlusion, lit by the
 * scene's lights and in the sun's shadows - ordinary triangles. Update
 * remeshes within the chunks' budget and swaps the results in.
 */
export class CsSdfMeshLayer {
	/** The chunks' look: vertex colours lit by the scene's lights. */
	public readonly Material = new MeshLambertNodeMaterial(
		{ vertexColors: true },
	);

	private readonly _meshes = new Map<string, Mesh>();

	/** False while the world's shaders compile: chunks stay out of the frame. */
	private _reveal = true;

	private readonly _palette: readonly Rgb[];

	private readonly _shadowLevels: number;

	/**
	 * With the shading state: the material of the chunks a dynamic edit
	 * reaches, cut where it changes the world; the others keep Material.
	 */
	public readonly CutMaterial: MeshLambertNodeMaterial | null = null;

	private readonly _nodes: SdfNodes | null;

	public constructor(
		private readonly _scene: Scene,
		public readonly Chunks: SdfChunkSource | null,
		options: CsSdfMeshLayerOptions = {},
	) {
		this._palette = options.Palette ?? CsDefaultPalette;
		this._shadowLevels = options.ShadowLevels ?? 2;
		this._nodes = options.Nodes ?? null;
		if ( this._nodes ) {
			const nodes = this._nodes;

			this.CutMaterial = new MeshLambertNodeMaterial(
				{ vertexColors: true },
			);
			// the meshes near darken the world (spheres standing for them)
			const occluded = materialColor.mul(
				nodes.OccluderLight( positionWorld, normalWorld ),
			);

			this.Material.colorNode = occluded;
			this.CutMaterial.colorNode = occluded;
			// (the shadow maps take the same mask: the light falls in)
			this.CutMaterial.maskNode = nodes.DynamicDistance(
				positionWorld,
				0,
				AllEdits,
			)
				.lessThanEqual( nodes.CarveThreshold );
		}
	}

	/**
	 * Before every frame: the chunks a dynamic edit reaches get the cut
	 * material, the others the plain one. Only what removes cuts: what an
	 * edit adds is drawn by its hull over the chunks.
	 */
	public AssignCuts(): void {
		const cut = this.CutMaterial;

		if ( !cut ) {
			return;
		}
		const reaches = this._nodes!.Dynamic.Edits
			.filter( ( edit ) => IsCarving( edit.Op ) || IsGlobal( edit.Op ) )
			.map( ( edit ) => SdfDynamicEdits.Reach( edit, 0.05 ) );

		for ( const mesh of this._meshes.values() ) {
			const { min, max } = mesh.geometry.boundingBox!;
			const reached = reaches.some( ( reach ) => !reach || (
				reach[0]! <= max.x && reach[3]! >= min.x
				&& reach[1]! <= max.y && reach[4]! >= min.y
				&& reach[2]! <= max.z && reach[5]! >= min.z ) );

			mesh.material = reached ? cut : this.Material;
		}
	}

	/** Chunks drawn now. */
	public get Count(): number {
		return this._meshes.size;
	}

	/** Triangles drawn now (skirts too): the tier's budget. */
	public get Triangles(): number {
		let total = 0;

		for ( const mesh of this._meshes.values() ) {
			total += mesh.geometry.index!.count / 3;
		}
		return total;
	}

	/** The mesh drawn for a chunk key, if any. */
	public MeshOf( key: string ): Mesh | undefined {
		return this._meshes.get( key );
	}

	/** Takes the chunks the source has ready; returns what changed. */
	public Update(): MeshChunksUpdate {
		const update = this.Chunks?.Update()
			?? { Built: [], Removed: [], Remaining: 0 };

		this.Apply( update );
		return update;
	}

	/** Hide chunks until the colour and shadow shaders have compiled. */
	public Hold(): void {
		this._reveal = false;
		for ( const mesh of this._meshes.values() ) {
			mesh.visible = false;
		}
	}

	/** The shaders are ready: the chunks may draw. */
	public Reveal(): void {
		this._reveal = true;
		for ( const mesh of this._meshes.values() ) {
			mesh.visible = true;
		}
	}

	/** Drops every chunk (a new scene). */
	public Clear(): void {
		for ( const key of [ ...this._meshes.keys() ] ) {
			this.Drop( key );
		}
	}

	/** Swaps in rebuilt chunks and drops the ones that left. */
	public Apply( update: MeshChunksUpdate ): void {
		for ( const key of update.Removed ) {
			this.Drop( key );
		}
		for ( const chunk of update.Built ) {
			const drawn = this._meshes.get( chunk.Key );

			if ( drawn && chunk.Mesh.Indices.length > 0 ) {
				// rebuilt: the same mesh, a new geometry - the renderer keeps
				// its state for the object (a new one in every pass and shadow
				// cascade was most of a pit's frame)
				// (the old one freed first: the renderer drops what it kept
				// for it, then takes the new one)
				drawn.geometry.dispose();
				drawn.geometry = this.Geometry( chunk );
				drawn.castShadow = ( chunk.Level ?? 0 ) < this._shadowLevels;
				continue;
			}
			this.Drop( chunk.Key );
			if ( chunk.Mesh.Indices.length > 0 ) {
				this._meshes.set( chunk.Key, this.Build( chunk ) );
			}
		}
	}

	public Dispose(): void {
		this.Clear();
		this.Material.dispose();
		this.CutMaterial?.dispose();
		this.Chunks?.Dispose();
	}

	private Build( chunk: SdfChunk ): Mesh {
		const mesh = new Mesh( this.Geometry( chunk ), this.Material );

		mesh.castShadow = ( chunk.Level ?? 0 ) < this._shadowLevels;
		mesh.visible = this._reveal;
		// the world, not a body: presses no grass, occludes nothing
		mesh.userData["cseBody"] = false;
		mesh.receiveShadow = true;
		this._scene.add( mesh );
		return mesh;
	}

	/** A chunk's geometry: its vertices coloured by their materials. */
	private Geometry( chunk: SdfChunk ): BufferGeometry {
		const data = chunk.Mesh;
		const count = data.Ao.length;
		const colors = new Float32Array( count * 3 );
		const palette = this._palette;

		for ( let v = 0; v < count; v++ ) {
			// two materials fade where the surfaces merged
			const a = palette[data.MaterialIds[v]! % palette.length]!;
			const b = palette[data.MaterialIdsB[v]! % palette.length]!;
			const t = data.MaterialMix[v]! / 255;
			const ao = data.Ao[v]!;

			// sRGB as the Babylon renderer takes them, into three.js's linear
			colors[v * 3] = Linear( ( a.r + ( b.r - a.r ) * t ) * ao );
			colors[v * 3 + 1] = Linear( ( a.g + ( b.g - a.g ) * t ) * ao );
			colors[v * 3 + 2] = Linear( ( a.b + ( b.b - a.b ) * t ) * ao );
		}
		const geometry = new BufferGeometry();

		geometry.setAttribute(
			"position",
			new BufferAttribute( data.Positions, 3 ),
		);
		geometry.setAttribute(
			"normal",
			new BufferAttribute( data.Normals, 3 ),
		);
		geometry.setAttribute( "color", new BufferAttribute( colors, 3 ) );
		// (the chunks wind counter-clockwise seen from outside, as three.js's
		// front faces do)
		geometry.setIndex( new BufferAttribute( data.Indices, 1 ) );
		geometry.computeBoundingSphere();
		geometry.computeBoundingBox();
		return geometry;
	}

	private Drop( key: string ): void {
		const mesh = this._meshes.get( key );

		if ( mesh ) {
			this._scene.remove( mesh );
			mesh.geometry.dispose();
			// the renderer's per-object state (uniform buffers, bind groups,
			// in the main and the shadow passes) goes only on the object's own
			// dispose event, as InstancedMesh.dispose sends it: without it
			// every rebuilt chunk left its GPU memory behind (sdf-digging grew
			// the GPU process by 70 MB a second)
			mesh.dispatchEvent( { type: "dispose" } );
			this._meshes.delete( key );
		}
	}
}

/** An sRGB component as a linear one. */
function Linear( c: number ): number {
	return c < 0.04045
		? c * 0.0773993808
		: ( c * 0.9478672986 + 0.0521327014 ) ** 2.4;
}
