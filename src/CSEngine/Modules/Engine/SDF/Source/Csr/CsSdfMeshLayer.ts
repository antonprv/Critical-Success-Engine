// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BatchedMesh,
	Box3,
	BufferAttribute,
	BufferGeometry,
	Matrix4,
	Mesh,
	MeshLambertNodeMaterial,
	Sphere,
	type Camera,
	type Object3D,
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
import { CsSdfPointCloud, SplatSize } from "./CsSdfPoints";
import { CsSdfDrawBatch } from "./CsSdfDrawBatch";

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
	/**
	 * Chunks at this level and farther may use points (none: meshes only).
	 * UpdateView keeps large projected footprints as meshes.
	 */
	PointLevel?: number;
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
 * The mesh tier on CSRender (sdf-design.md 22.3): chunks that share a
 * material and a shadow class are one BatchedMesh, coloured per vertex by
 * material and baked occlusion. Update remeshes within the chunks' budget
 * and swaps that geometry into the batch.
 */
export class CsSdfMeshLayer {
	/** The chunks' look: vertex colours lit by the scene's lights. */
	public readonly Material = new MeshLambertNodeMaterial(
		{ vertexColors: true },
	);

	private readonly _drawn = new Map<string, DrawnChunk>();

	private readonly _chunks = new Map<string, SdfChunk>();

	private readonly _pointCandidates = new Map<string, SdfChunk>();

	private readonly _batches: SdfChunkBatch[] = [];

	/**
	 * False while the world's shaders compile: chunks stay out of the frame.
	 */
	private _reveal = true;

	/** Bumps when chunks are added, rebuilt or dropped. */
	private _structure = 0;

	private _cutVersion = -1;

	private _cutStructure = -1;

	private readonly _palette: readonly Rgb[];

	private readonly _shadowLevels: number;

	/**
	 * With the shading state: the material of the chunks a dynamic edit
	 * reaches, cut where it changes the world; the others keep Material.
	 */
	public readonly CutMaterial: MeshLambertNodeMaterial | null = null;

	/** From here outward, chunks may use points. Infinity: meshes only. */
	public set PointLevel( level: number ) {
		this._pointLevel = level;
		this._pointCandidates.clear();
		if ( Number.isFinite( level ) ) {
			this.Points ??= new CsSdfPointCloud( this._scene );
			this.Points.Show( this._reveal );
		}
		this.Apply(
			{ Built: [ ...this._chunks.values() ], Removed: [], Remaining: 0 },
		);
	}

	private readonly _nodes: SdfNodes | null;

	/** Chunks whose level and screen footprint qualify for points. */
	public Points: CsSdfPointCloud | null;

	private _pointLevel: number;

	private _view: Camera | null = null;

	private _viewHeight = 0;

	private readonly _footprints = new WeakMap<SdfChunk, {
		Sphere: Sphere; Size: number;
	}>();

	/**
	 * Keep visible point footprints below two physical pixels. The nearer
	 * mesh stays until 1.5 px, so camera motion inside the band is stable.
	 * Without a view, standalone layers retain their level-only selection.
	 */
	public UpdateView( camera: Camera, height: number ): void {
		this._view = camera;
		this._viewHeight = height;
		if ( this._pointCandidates.size > 0 ) {
			camera.updateMatrixWorld();
			this._pointCandidates.forEach( this.UpdateChunkView );
		}
	}

	private readonly UpdateChunkView = ( chunk: SdfChunk ): void => {
		if ( this.AsPointsInternal( chunk ) === this._drawn.has( chunk.Key ) ) {
			this._structure++;
			this.DrawInternal( chunk );
		}
	};

	public constructor(
		private readonly _scene: Object3D,
		public readonly Chunks: SdfChunkSource | null,
		options: CsSdfMeshLayerOptions = {},
	) {
		this._palette = options.Palette ?? CsDefaultPalette;
		this._shadowLevels = options.ShadowLevels ?? 2;
		this._nodes = options.Nodes ?? null;
		this._pointLevel = options.PointLevel ?? Number.POSITIVE_INFINITY;
		this.Points = Number.isFinite( this._pointLevel )
			? new CsSdfPointCloud( _scene )
			: null;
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
		const version = this._nodes!.Dynamic.Version;

		if ( version === this._cutVersion
			&& this._structure === this._cutStructure ) {
			return;
		}
		this._cutVersion = version;
		this._cutStructure = this._structure;
		const reaches = this._nodes!.Dynamic.Edits
			.filter( ( edit ) => IsCarving( edit.Op ) || IsGlobal( edit.Op ) )
			.map( ( edit ) => this._nodes!.WorldBounds( SdfDynamicEdits.Reach( edit, 0.05 ) ) );

		for ( const drawn of this._drawn.values() ) {
			const { min, max } = drawn.mesh.geometry.boundingBox!;
			const reached = reaches.some( ( reach ) => !reach || (
				reach[0]! <= max.x && reach[3]! >= min.x
				&& reach[1]! <= max.y && reach[4]! >= min.y
				&& reach[2]! <= max.z && reach[5]! >= min.z ) );

			if ( reached !== drawn.cut ) {
				this.PlaceInternal( drawn, reached );
			}
		}
	}

	/** Chunks drawn now. */
	public get Count(): number {
		return this._drawn.size;
	}

	/** Triangles drawn now (skirts too): the tier's budget. */
	public get Triangles(): number {
		let total = 0;

		for ( const drawn of this._drawn.values() ) {
			total += drawn.mesh.geometry.index!.count / 3;
		}
		return total;
	}

	/** The mesh drawn for a chunk key, if any. */
	public MeshOf( key: string ): Mesh | undefined {
		return this._drawn.get( key )?.mesh;
	}

	/** Includes empty and point chunks: applied geometry, not draw count. */
	public RevisionOf( key: string ): number {
		return this._chunks.get( key )?.Version ?? -1;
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
		for ( const drawn of this._drawn.values() ) {
			drawn.mesh.visible = false;
		}
		for ( const batch of this._batches ) {
			batch.Show( false );
		}
		this.Points?.Show( false );
	}

	/** The shaders are ready: the chunks may draw. */
	public Reveal(): void {
		this._reveal = true;
		for ( const drawn of this._drawn.values() ) {
			drawn.mesh.visible = true;
		}
		for ( const batch of this._batches ) {
			batch.Show( true );
		}
		this.Points?.Show( true );
	}

	/** Drops every chunk (a new scene). */
	public Clear(): void {
		this._chunks.clear();
		this._pointCandidates.clear();
		for ( const key of [ ...this._drawn.keys() ] ) {
			this.DropInternal( key );
		}
		this.Points?.Clear();
	}

	/** Swaps in rebuilt chunks and drops the ones that left. */
	public Apply( update: MeshChunksUpdate ): void {
		this._structure++;
		for ( const key of update.Removed ) {
			this._chunks.delete( key );
			this._pointCandidates.delete( key );
			this.DropInternal( key );
		}
		for ( const chunk of update.Built ) {
			this._chunks.set( chunk.Key, chunk );
			this._pointCandidates.delete( chunk.Key );
			if ( ( chunk.Level ?? 0 ) >= this._pointLevel
				&& chunk.Mesh.Indices.length > 0 ) {
				this._pointCandidates.set( chunk.Key, chunk );
			}
			// Rebuilds may reuse the chunk object with new vertex arrays.
			this._footprints.delete( chunk );
			this.DrawInternal( chunk );
		}
	}

	private DrawInternal( chunk: SdfChunk ): void {
		const drawn = this._drawn.get( chunk.Key );

		if ( this.AsPointsInternal( chunk ) ) {
			this.DropInternal( chunk.Key );
			this.Points!.Set( chunk, this.ColorsInternal( chunk ) );
			return;
		}
		this.Points?.Remove( chunk.Key );
		if ( drawn && chunk.Mesh.Indices.length > 0 ) {
			// The batch copies these attributes; retain the source wrappers.
			const geometry = this.GeometryInternal( chunk, drawn.mesh.geometry );
			const shadow = ( chunk.Level ?? 0 ) < this._shadowLevels;

			drawn.mesh.castShadow = shadow;
			if ( shadow !== drawn.shadow ) {
				this.PlaceInternal( drawn, drawn.cut );
			} else {
				drawn.batch!.Replace( drawn, geometry );
			}
			return;
		}
		this.DropInternal( chunk.Key );
		if ( chunk.Mesh.Indices.length > 0 ) {
			this._drawn.set( chunk.Key, this.BuildInternal( chunk ) );
		}
	}

	public Dispose(): void {
		this.Clear();
		for ( const batch of this._batches ) {
			batch.Mesh.dispose();
		}
		this._batches.length = 0;
		this.Points?.Dispose();
		this.Material.dispose();
		this.CutMaterial?.dispose();
		this.Chunks?.Dispose();
	}

	private BuildInternal( chunk: SdfChunk ): DrawnChunk {
		const mesh = new Mesh( this.GeometryInternal( chunk ), this.Material );
		const drawn: DrawnChunk = {
			mesh,
			shadow: ( chunk.Level ?? 0 ) < this._shadowLevels,
			cut: false,
			batch: null,
			geometryId: -1,
			instanceId: -1,
		};

		mesh.castShadow = drawn.shadow;
		mesh.visible = this._reveal;
		mesh.receiveShadow = true;
		// the world, not a body: presses no grass, occludes nothing
		mesh.userData["cseBody"] = false;
		this.PlaceInternal( drawn, false );
		return drawn;
	}

	/** Moves a chunk into the batch for this cut and shadow class. */
	private PlaceInternal( drawn: DrawnChunk, cut: boolean ): void {
		const shadow = drawn.mesh.castShadow;

		drawn.batch?.Detach( drawn );
		drawn.cut = cut;
		drawn.shadow = shadow;
		drawn.mesh.material = cut && this.CutMaterial
			? this.CutMaterial
			: this.Material;
		drawn.batch = this.BatchInternal( drawn.cut, shadow );
		drawn.batch.Attach( drawn );
		drawn.batch.Show( this._reveal );
	}

	private BatchInternal( cut: boolean, shadow: boolean ): SdfChunkBatch {
		const material = cut && this.CutMaterial
			? this.CutMaterial
			: this.Material;
		let batch = this._batches.find(
			( item ) => item.Material === material && item.Shadow === shadow,
		);

		if ( !batch ) {
			batch = new SdfChunkBatch( this._scene, material, shadow );
			this._batches.push( batch );
		}
		return batch;
	}

	/** The same material blends and baked occlusion for meshes and splats. */
	private ColorsInternal( chunk: SdfChunk, reuse?: Float32Array ): Float32Array {
		const data = chunk.Mesh;
		const count = data.Ao.length;
		const colors = reuse?.length === count * 3
			? reuse : new Float32Array( count * 3 );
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
		return colors;
	}

	/** A chunk's geometry: its vertices coloured by their materials. */
	private GeometryInternal(
		chunk: SdfChunk,
		geometry = new BufferGeometry(),
	): BufferGeometry {
		const data = chunk.Mesh;
		const colors = geometry.getAttribute( "color" ) as
			BufferAttribute | undefined;

		this.AttributeInternal( geometry, "position", data.Positions, 3 );
		this.AttributeInternal( geometry, "normal", data.Normals, 3 );
		this.AttributeInternal( geometry, "color", this.ColorsInternal(
			chunk, colors?.array as Float32Array | undefined,
		), 3 );
		// (the chunks wind counter-clockwise seen from outside, as three.js's
		// front faces do)
		const index = geometry.getIndex();

		if ( index?.array.length === data.Indices.length ) {
			index.array = data.Indices;
			index.needsUpdate = true;
		} else {
			geometry.setIndex( new BufferAttribute( data.Indices, 1 ) );
		}
		geometry.computeBoundingSphere();
		geometry.computeBoundingBox();
		return geometry;
	}

	/** Rebind transferred arrays without another copy or stale item counts. */
	private AttributeInternal(
		geometry: BufferGeometry,
		name: string,
		data: Float32Array,
		size: number,
	): void {
		const attribute = geometry.getAttribute( name ) as
			BufferAttribute | undefined;

		if ( attribute?.array.length === data.length ) {
			attribute.array = data;
			attribute.needsUpdate = true;
		} else {
			geometry.setAttribute( name, new BufferAttribute( data, size ) );
		}
	}

	private DropInternal( key: string ): void {
		const drawn = this._drawn.get( key );

		if ( drawn ) {
			drawn.batch!.Detach( drawn );
			drawn.mesh.geometry.dispose();
			// the renderer's per-object state goes on the object's dispose
			// event
			drawn.mesh.dispatchEvent( { type: "dispose" } );
			this._drawn.delete( key );
		}
		this.Points?.Remove( key );
	}

	/** A candidate with a small enough footprint when a view is known. */
	private AsPointsInternal( chunk: SdfChunk ): boolean {
		if ( ( chunk.Level ?? 0 ) < this._pointLevel
			|| chunk.Mesh.Indices.length === 0 ) {
			return false;
		}
		const camera = this._view;

		if ( !camera ) {
			return true;
		}
		if ( this._viewHeight <= 0 ) {
			return false;
		}
		let footprint = this._footprints.get( chunk );

		if ( !footprint ) {
			footprint = {
				Sphere: new Box3().setFromArray( chunk.Mesh.Positions )
					.getBoundingSphere( new Sphere() ),
				Size: SplatSize( chunk.Mesh.Positions, chunk.Mesh.Indices ),
			};
			this._footprints.set( chunk, footprint );
		}
		const sphere = footprint.Sphere;
		const center = sphere.center;
		const view = camera.matrixWorldInverse.elements;
		const depth = -( view[2]! * center.x + view[6]! * center.y
			+ view[10]! * center.z + view[14]! ) - sphere.radius;

		if ( depth <= 0 ) {
			return false;
		}
		const projection = camera.projectionMatrix.elements;
		const pixels = footprint.Size * Math.abs( projection[5]! )
			* this._viewHeight / 2 / ( projection[15] === 0 ? depth : 1 );

		return pixels <= ( this._drawn.has( chunk.Key ) ? 1.5 : 2 );
	}
}

/** One chunk inside a shared batch. The mesh keeps its geometry for tests. */
interface DrawnChunk {
	mesh: Mesh;
	shadow: boolean;
	cut: boolean;
	batch: SdfChunkBatch | null;
	geometryId: number;
	instanceId: number;
}

/**
 * Chunks of one material and one shadow class: one draw, grown as they
 * arrive. An empty batch leaves the scene.
 */
class SdfChunkBatch {
	public readonly Mesh: BatchedMesh;

	private _vertices = 8192;

	private _indices = 16384;

	private _instances = 32;

	private _mounted = false;

	private _hasHoles = false;

	public constructor(
		private readonly _scene: Object3D,
		public readonly Material: MeshLambertNodeMaterial,
		public readonly Shadow: boolean,
	) {
		this.Mesh = new CsSdfDrawBatch(
			this._instances,
			this._vertices,
			this._indices,
			Material,
		);
		this.Mesh.castShadow = Shadow;
		this.Mesh.receiveShadow = true;
		this.Mesh.frustumCulled = false;
		this.Mesh.userData["cseBody"] = false;
	}

	public Show( visible: boolean ): void {
		this.Mesh.visible = visible;
	}

	public Attach( drawn: DrawnChunk ): void {
		const geometry = drawn.mesh.geometry;
		const vertices = geometry.getAttribute( "position" ).count;
		const indices = geometry.getIndex()!.count;

		this.GrowInternal( vertices, indices );
		drawn.geometryId = this.Mesh.addGeometry( geometry );
		drawn.instanceId = this.Mesh.addInstance( drawn.geometryId );
		this.Mesh.setMatrixAt( drawn.instanceId, Identity );
		if ( !this._mounted ) {
			this._scene.add( this.Mesh );
			this._mounted = true;
		}
	}

	public Replace( drawn: DrawnChunk, geometry: BufferGeometry ): void {
		try {
			this.Mesh.setGeometryAt( drawn.geometryId, geometry );
			return;
		} catch {
			// the reserved range is smaller than the new chunk
		}
		this.Detach( drawn );
		this.Attach( drawn );
	}

	public Detach( drawn: DrawnChunk ): void {
		this.Mesh.deleteInstance( drawn.instanceId );
		this.Mesh.deleteGeometry( drawn.geometryId );
		this._hasHoles = true;
		drawn.instanceId = -1;
		drawn.geometryId = -1;
		if ( this.Mesh.instanceCount === 0 && this._mounted ) {
			this._scene.remove( this.Mesh );
			this._mounted = false;
		}
	}

	private GrowInternal( vertices: number, indices: number ): void {
		// BatchedMesh appends geometry even when it reuses a deleted id.
		// Reclaim those ranges before growing a streaming world's buffers.
		if ( this._hasHoles && ( this.Mesh.unusedVertexCount < vertices
			|| this.Mesh.unusedIndexCount < indices ) ) {
			this.Mesh.optimize();
			this._hasHoles = false;
		}
		if ( this.Mesh.unusedVertexCount < vertices
			|| this.Mesh.unusedIndexCount < indices ) {
			this._vertices = Math.max(
				this._vertices * 2,
				this._vertices + vertices,
			);
			this._indices = Math.max(
				this._indices * 2,
				this._indices + indices,
			);
			this.Mesh.setGeometrySize( this._vertices, this._indices );
		}
		if ( this.Mesh.instanceCount + 1 > this._instances ) {
			this._instances *= 2;
			this.Mesh.setInstanceCount( this._instances );
		}
	}
}

const Identity = new Matrix4();

/** An sRGB component as a linear one. */
function Linear( c: number ): number {
	return c < 0.04045
		? c * 0.0773993808
		: ( c * 0.9478672986 + 0.0521327014 ) ** 2.4;
}
