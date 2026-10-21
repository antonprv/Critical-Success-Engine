# Test assets of the demo page

Not shipped: the demo page and the pixel tests (`E2E/`) load them.

| File | What it tests | Origin | Licence |
|---|---|---|---|
| `RobotExpressive.glb` | glTF, skinning and animation, morph targets | three.js `examples/models/gltf/RobotExpressive`: model by Tomás Laulhé (Quaternius), morph targets by Don McCurdy | CC0 1.0 |
| `knot-meshopt.glb` | `EXT_meshopt_compression` | ours: `MakeMeshopt.mjs` (three.js's torus knot, meshoptimizer's encoder) | as the engine |
| `bunny.drc` | Draco | three.js `examples/models/draco`: the Stanford Bunny, Stanford Computer Graphics Laboratory | free to use with acknowledgement (Stanford 3D Scanning Repository) |
| `2d_etc1s.ktx2`, `2d_uastc.ktx2` | KTX2 with Basis Universal (ETC1S, UASTC) | three.js `examples/textures/ktx2` (its test images) | MIT, as three.js |
