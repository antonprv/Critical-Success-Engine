// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BatchedMesh,
	type BufferGeometry,
	type Camera,
	type Material,
} from "three/webgpu";

/** The draw-list hook of the renderer's carried-over BatchedMesh. */
interface BatchDrawState {
	_visibilityChanged: boolean;
	_matricesTexture: { version: number; };
	_indirectTexture: { image: { data: Uint32Array; }; needsUpdate: boolean; };
	_multiDrawStarts: Int32Array;
	_multiDrawCounts: Int32Array;
	_multiDrawCount: number;
	_multiDrawBytesPerElement: number;
	_updateDrawParameters( camera: Camera, geometry: BufferGeometry,
		material: Material ): void;
}

interface DrawView {
	Camera: Camera;
	Used: number;
	Revision: number;
	Geometry: BufferGeometry | null;
	Sorted: boolean;
	Culled: boolean;
	Transparent: boolean;
	Wireframe: boolean;
	Coordinate: number;
	Reversed: boolean;
	ElementBytes: number;
	Vertices: number;
	Matrices: Float64Array;
	Starts: Int32Array;
	Counts: Int32Array;
	Ids: Uint32Array;
	Count: number;
	Bytes: number;
}

const Upstream = BatchedMesh.prototype as unknown as BatchDrawState;
const MaxCachedViews = 8;

/**
 * Retain the exact culled/sorted ranges of stationary SDF views. Shadow
 * cameras keep separate lists; geometry, visibility and matrices invalidate
 * every view. No recorded GPU commands or material bindings are retained.
 */
export class CsSdfDrawBatch extends BatchedMesh {
	/** Keep the upstream callback's receiver type when extending the batch. */
	public override customSort: BatchedMesh["customSort"] = null;

	private readonly _views: DrawView[] = [];

	private _last: DrawView | null = null;

	private _revision = 0;

	private _used = 0;

	private _matrixVersion = -1;

	/** Bounded regardless of how many cameras a scene creates. */
	public get CachedViews(): number {
		return this._views.length;
	}

	/** Renderer hook: both WebGPU's batch node and WebGL's draw call use it. */
	public _updateDrawParameters(
		camera: Camera,
		geometry: BufferGeometry,
		material: Material,
	): void {
		const state = this as unknown as BatchDrawState;
		const extended = camera as Camera & {
			isArrayCamera?: boolean; reversedDepth?: boolean;
		};

		if ( state._visibilityChanged
			|| this._matrixVersion !== state._matricesTexture.version ) {
			this._revision++;
			this._matrixVersion = state._matricesTexture.version;
			for ( const view of this._views ) {
				view.Geometry = null;
			}
		}
		// Array cameras have independently moving subviews; a custom sort
		// can depend on arbitrary state outside the camera and the batch.
		if ( extended.isArrayCamera || this.customSort !== null
			|| ( !this.sortObjects && !this.perObjectFrustumCulled ) ) {
			Upstream._updateDrawParameters.call(
				this,
				camera,
				geometry,
				material,
			);
			this._last = null;
			return;
		}
		const view = this.ViewForInternal( camera, state );
		const wireframe = Boolean( ( material as Material & {
			wireframe?: boolean;
		} ).wireframe );
		const bytes = geometry.index?.array.BYTES_PER_ELEMENT ?? 1;
		const vertices = geometry.getAttribute( "position" )?.count ?? 0;

		view.Used = ++this._used;
		if ( view.Revision === this._revision && view.Geometry === geometry
			&& view.Sorted === this.sortObjects
			&& view.Culled === this.perObjectFrustumCulled
			&& view.Transparent === material.transparent
			&& view.Wireframe === wireframe
			&& view.Coordinate === camera.coordinateSystem
			&& view.Reversed === Boolean( extended.reversedDepth )
			&& view.ElementBytes === bytes && view.Vertices === vertices
			&& this.SameMatricesInternal( view, camera ) ) {
			if ( this._last !== view ) {
				state._multiDrawStarts.set( view.Starts );
				state._multiDrawCounts.set( view.Counts );
				state._indirectTexture.image.data.set( view.Ids );
				state._multiDrawCount = view.Count;
				state._multiDrawBytesPerElement = view.Bytes;
				state._indirectTexture.needsUpdate = true;
			}
			this._last = view;
			return;
		}
		Upstream._updateDrawParameters.call( this, camera, geometry, material );
		view.Revision = this._revision;
		view.Geometry = geometry;
		view.Sorted = this.sortObjects;
		view.Culled = this.perObjectFrustumCulled;
		view.Transparent = material.transparent;
		view.Wireframe = wireframe;
		view.Coordinate = camera.coordinateSystem;
		view.Reversed = Boolean( extended.reversedDepth );
		view.ElementBytes = bytes;
		view.Vertices = vertices;
		view.Matrices.set( camera.projectionMatrix.elements, 0 );
		view.Matrices.set( camera.matrixWorldInverse.elements, 16 );
		view.Matrices.set( camera.matrixWorld.elements, 32 );
		view.Matrices.set( this.matrixWorld.elements, 48 );
		if ( view.Starts.length !== state._multiDrawStarts.length ) {
			view.Starts = new Int32Array( state._multiDrawStarts.length );
			view.Counts = new Int32Array( state._multiDrawCounts.length );
		}
		if ( view.Ids.length !== state._indirectTexture.image.data.length ) {
			view.Ids = new Uint32Array(
				state._indirectTexture.image.data.length,
			);
		}
		view.Starts.set( state._multiDrawStarts );
		view.Counts.set( state._multiDrawCounts );
		view.Ids.set( state._indirectTexture.image.data );
		view.Count = state._multiDrawCount;
		view.Bytes = state._multiDrawBytesPerElement;
		this._last = view;
	}

	public override dispose(): void {
		this._views.length = 0;
		this._last = null;
		super.dispose();
	}

	public override copy( source: BatchedMesh ): this {
		this._views.length = 0;
		this._last = null;
		this._matrixVersion = -1;
		super.copy( source );
		return this;
	}

	private SameMatricesInternal( view: DrawView, camera: Camera ): boolean {
		const saved = view.Matrices;
		const projection = camera.projectionMatrix.elements;
		const inverse = camera.matrixWorldInverse.elements;
		const world = camera.matrixWorld.elements;
		const batch = this.matrixWorld.elements;

		for ( let i = 0; i < 16; i++ ) {
			if ( saved[i] !== projection[i] || saved[i + 16] !== inverse[i]
				|| saved[i + 32] !== world[i] || saved[i + 48] !== batch[i] ) {
				return false;
			}
		}
		return true;
	}

	private ViewForInternal( camera: Camera, state: BatchDrawState ): DrawView {
		for ( const view of this._views ) {
			if ( view.Camera === camera ) {
				return view;
			}
		}
		if ( this._views.length === MaxCachedViews ) {
			let oldest = this._views[0]!;

			for ( const view of this._views ) {
				if ( view.Used < oldest.Used ) {
					oldest = view;
				}
			}
			oldest.Camera = camera;
			oldest.Revision = -1;
			return oldest;
		}
		const view: DrawView = {
			Camera: camera, Used: 0, Revision: -1, Geometry: null,
			Sorted: true, Culled: true, Transparent: false, Wireframe: false,
			Coordinate: 0, Reversed: false, ElementBytes: 0, Vertices: 0,
			Matrices: new Float64Array( 64 ),
			Starts: new Int32Array( state._multiDrawStarts.length ),
			Counts: new Int32Array( state._multiDrawCounts.length ),
			Ids: new Uint32Array( state._indirectTexture.image.data.length ),
			Count: 0, Bytes: 0,
		};

		this._views.push( view );
		return view;
	}
}
