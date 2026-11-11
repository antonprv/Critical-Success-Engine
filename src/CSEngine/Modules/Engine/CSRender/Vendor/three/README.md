# three.js, carried over

The part of [three.js](https://github.com/mrdoob/three.js) that CSRender is built on: everything `src/Three.WebGPU.js`
imports (the core, the node system and TSL, `renderers/common`, the WebGPU and WebGL2 backends) - 589 files of `src/` -
and the add-ons it uses, from `examples/jsm`: cascaded shadows (`csm/CSMShadowNode.js`, `csm/CSMFrustum.js`),
Forward+ clustered lighting (`lighting/ClusteredLighting.js`, `tsl/lighting/ClusteredLightsNode.js`), the
room environment for image-based light (`environments/RoomEnvironment.js`), the loaders (`loaders/GLTFLoader.js`,
`DRACOLoader.js`, `KTX2Loader.js`, with `utils/BufferGeometryUtils.js`, `SkeletonUtils.js`, `WorkerPool.js`,
`math/ColorSpaces.js`) and their decoders (`libs/`: Draco and Basis Universal - Apache-2.0, their `README.md` beside
them; meshoptimizer's decoder, ktx-parse, zstddec - MIT).

- Upstream: three.js r187dev (the development branch just after `0.186.0`; `REVISION` in `src/constants.js`), commit
  `d94661f706`. Its types: `@types/three` 0.186.0, the nearest published.
- Licence: MIT, `LICENSE` here.
- Changes: line endings (LF), and the table below. A changed file gets a `// CSE: <what and why>` comment at the change, and its
  line in the table below. Files are rewritten to TypeScript as they are changed.

| File | Change |
|---|---|
| `src/renderers/common/Renderer.js` | CSE async compile work items retain the temporary override graph and source material, not just the side. Each compiler turn restores explicit targets as well as framebuffer targets; failed node builds also restore the captured state. This lets shadow-mask variants compile while live frames keep their own state. |
| `src/textures/Data3DTexture.js`, `src/renderers/webgl-fallback/utils/WebGLTextureUtils.js`, `src/renderers/webgpu/utils/WebGPUTextureUtils.js` | 3D textures mark compact XYZ boxes as well as slices. WebGPU combines adjacent boxes or Z slices into volume writes, after flushing pending commands; the first upload initializes the whole texture. The box queue is capped at 64, with full dirty slices as the overflow and WebGL fallback. Flipped textures retain the upstream slice path. |
| `src/nodes/core/NodeBuilder.js` | `buildFunctionNode` keeps a laid-out function's code for one builder and one shader stage, not for the backend: built again in each shader, it declares there the uniforms it reads (kept for the backend, a later shader had them undeclared, so a function reading uniforms could have no layout and was inlined at every call) |
| `examples/jsm/csm/CSMShadowNode.js` | the cascade is picked by the depth of the material's `receivedShadowPositionNode` where it has one (a ray-marched SDF surface lies far from the faces drawn), else by the fragment's, as before |
| `src/renderers/common/Pipelines.js` | `asyncPipelines`: a pipeline a frame needs is made in the background (the backend's async creation, as `compileAsync` does) and its object drawn once it is ready (`isReady`), instead of the frame waiting for the GPU process to compile its shaders (CSRender turns it on for WebGPU: an SDF world's shadow pipelines stopped the frames for seconds as the scene started). In-flight promises are tracked until settlement; `whenReady` lets loading also await cached jobs that began before `compileAsync`, without blocking ordinary draws or allocating a collector per draw. Disposal clears pending references |
| `src/renderers/common/nodes/NodeManager.js` | `getCacheKey` takes the lights' graph key from its cache by version and computes only the lights' own part (`customCacheKey`) each call: forcing the whole graph's key every frame made sets, arrays and strings per node |
| `src/renderers/common/RenderContext.js` | `getCacheKey` writes the numbers it hashes into one scratch array by index (a new array and an iterator per call were garbage every frame) |
| `src/renderers/common/RenderContexts.js` | `get` keeps the context it found for a render target (a WeakMap; the canvas under one key), MRT and call depth while the target's attachments are as they were: the key strings were made on every call |
| `src/renderers/webgpu/WebGPUBackend.js` | `_getRenderPassDescriptor`: the default clear colour of the attachments is one shared object (nothing changes it in place), not a new one per attachment every frame. `getRenderCacheKey` omits the redundant output colour space: shader-stage identity already includes the complete WGSL conversion, while target formats and other native states remain keyed; identical linear/untagged intermediate draws can share a PSO |
| `src/renderers/common/QuadMesh.js` | the full-screen triangle has a `cse_vertexIndex` attribute (0, 1, 2): WebGL1's vertex index, GLSL ES 1.00 has no `gl_VertexID` |
| `examples/jsm/csm/CSMFrustum.js`, `environments/RoomEnvironment.js`, `loaders/GLTFLoader.js`, `DRACOLoader.js`, `KTX2Loader.js`, `math/ColorSpaces.js`, `utils/BufferGeometryUtils.js`, `SkeletonUtils.js` | imports from `three/webgpu`, not `three` (the WebGPU build is the one there is here) |
