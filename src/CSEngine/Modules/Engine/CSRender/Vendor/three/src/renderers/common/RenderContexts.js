import RenderContext from './RenderContext.js';

// CSE: the key of the canvas's contexts in RenderContexts._known (no render target)
const _noTarget = {};

/**
 * This module manages the render contexts of the renderer.
 *
 * @private
 */
class RenderContexts {

	/**
	 * Constructs a new render context management component.
	 *
	 * @param {Renderer} renderer - The renderer.
	 */
	constructor( renderer ) {

		/**
		 * The renderer.
		 *
		 * @type {Renderer}
		 */
		this.renderer = renderer;

		/**
		 * A dictionary that manages render contexts.
		 *
		 * @type {Object<string,RenderContext>}
		 */
		this._renderContexts = {};

		/**
		 * CSE: the contexts get found, by target (`_noTarget` for the canvas): MRT, call depth, the target's
		 * attachments as they were, the context.
		 *
		 * @private
		 * @type {WeakMap<Object,Array<Object>>}
		 */
		this._known = new WeakMap();

	}

	/**
	 * Returns a render context for the given scene, camera and render target.
	 *
	 * @param {?RenderTarget} [renderTarget=null] - The active render target.
	 * @param {?MRTNode} [mrt=null] - The MRT configuration
	 * @param {?number} [callDepth=0] - The call depth of the renderer.
	 * @return {RenderContext} The render context.
	 */
	get( renderTarget = null, mrt = null, callDepth = 0 ) {

		// CSE: the context found for this target, MRT and call depth before, while the target's attachments are as
		// they were: the key strings below were made anew on every call - garbage a frame
		const owner = renderTarget === null ? _noTarget : renderTarget;
		let known = this._known.get( owner );

		if ( known === undefined ) {

			known = [];
			this._known.set( owner, known );

		}

		for ( let i = 0; i < known.length; i ++ ) {

			const entry = known[ i ];

			if ( entry.mrt === mrt && entry.callDepth === callDepth && ( renderTarget === null || (
				entry.count === renderTarget.textures.length && entry.format === renderTarget.texture?.format &&
				entry.type === renderTarget.texture?.type && entry.samples === renderTarget.samples &&
				entry.depthBuffer === renderTarget.depthBuffer && entry.stencilBuffer === renderTarget.stencilBuffer ) ) ) {

				return this._prepare( entry.context, renderTarget );

			}

		}

		//

		let attachmentState;

		if ( renderTarget === null ) {

			attachmentState = 'default';

		} else {

			const format = renderTarget.texture?.format;
			const type = renderTarget.texture?.type;
			const count = renderTarget.textures.length;

			attachmentState = `${ count }:${ format }:${ type }:${ renderTarget.samples }:${ renderTarget.depthBuffer }:${ renderTarget.stencilBuffer }`;

		}

		//

		const mrtState = ( mrt !== null ) ? mrt.id : 'default';

		//

		const stateKey = attachmentState + '-' + mrtState;
		const renderStateKey = stateKey + '-' + callDepth; // one render context per call depth keeps the bindings of nested renders separate

		let renderState = this._renderContexts[ renderStateKey ];

		if ( renderState === undefined ) {

			renderState = new RenderContext();
			renderState.mrt = mrt;
			renderState.stateKey = stateKey;

			this._renderContexts[ renderStateKey ] = renderState;

		}

		known.push( {
			mrt, callDepth, context: renderState,
			count: renderTarget?.textures.length, format: renderTarget?.texture?.format,
			type: renderTarget?.texture?.type, samples: renderTarget?.samples,
			depthBuffer: renderTarget?.depthBuffer, stencilBuffer: renderTarget?.stencilBuffer
		} );

		return this._prepare( renderState, renderTarget );

	}

	/**
	 * CSE: what get sets on a context each call.
	 *
	 * @private
	 * @param {RenderContext} renderState - The render context.
	 * @param {?RenderTarget} renderTarget - The active render target.
	 * @return {RenderContext} The render context.
	 */
	_prepare( renderState, renderTarget ) {

		if ( renderTarget !== null ) renderState.sampleCount = renderTarget.samples === 0 ? 1 : renderTarget.samples;

		renderState.clearDepthValue = this.renderer.getClearDepth();
		renderState.clearStencilValue = this.renderer.getClearStencil();

		return renderState;

	}

	/**
	 * Frees internal resources.
	 */
	dispose() {

		this._renderContexts = {};
		this._known = new WeakMap();

	}

}

export default RenderContexts;
