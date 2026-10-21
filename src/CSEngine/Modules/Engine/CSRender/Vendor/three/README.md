# three.js, carried over

The part of [three.js](https://github.com/mrdoob/three.js) that CSRender is built on: everything `src/Three.WebGPU.js`
imports (the core, the node system and TSL, `renderers/common`, the WebGPU and WebGL2 backends) - 589 files of `src/`.

- Upstream: three.js r187dev (the development branch just after `0.186.0`; `REVISION` in `src/constants.js`), commit
  `d94661f706`. Its types: `@types/three` 0.186.0, the nearest published.
- Licence: MIT, `LICENSE` here.
- Changes: none yet but line endings (LF). A changed file gets a `// CSE: <what and why>` comment at the change, and its
  line in the table below. Files are rewritten to TypeScript as they are changed.

| File | Change |
|---|---|
