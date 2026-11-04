# Project UI components

Put Vue 3 single-file components in `UIComponents/` beside your `.cseproject`.
Subfolders are supported. Open the project in UI Designer to load them into its
Palette. Reopen the designer after changing a component's implementation or metadata;
save your UI document first. Play uses the same components. Game and Program builds
compile the original Vue files with the application's Vue runtime.

```vue
<script setup>
defineOptions({
  ui: { name: 'Score card', category: 'Gameplay', size: [200, 80] }
});
defineProps({
  score: { type: Number, default: 0, ui: 'Score' },
  caption: { type: String, default: 'Score', ui: { label: 'Caption' } },
  mode: { type: String, default: 'normal',
    ui: { label: 'Mode', choices: ['normal', 'compact'] } }
});
defineEmits(['activate']);
</script>

<template>
  <button class="score-card" @click="$emit('activate', score)">
    {{ caption }}: {{ score }}
    <slot />
  </button>
</template>

<style scoped>
.score-card { width: 100%; height: 100%; }
</style>
```

`ui.name` and `ui.category` are required to offer the component in the Palette.
`ui.size` is its initial width and height, in pixels; the default is `[160, 48]`.
The layout stores a stable type such as `project:ScoreCard` or
`project:Gameplay/ScoreCard`, derived from the path without `.vue`. Renaming the
file requires updating documents that use that type. A helper component without
`ui` metadata can be imported by another component without appearing in the Palette.

Only props with a truthy `ui` annotation appear in the inspector. Use runtime
`defineProps({...})` declarations for these props, including in TypeScript SFCs.
Type-only `defineProps<T>()` cannot express inspector annotations. `ui: true` uses
the prop name as its label; a string specifies a label. An object can specify
`label`, `kind` and `choices`. Supported kinds are `text`, `number`, `boolean`,
`lines`, `items`, `choice`, `json` and `rules`. String, Number and Boolean infer
their respective kinds; other types infer JSON. Choices infer `choice` and must
be a nonempty string array. Defaults must be valid JSON and match the kind.
Object and array defaults use Vue's factory convention.

Declared `emits` appear as events in the designer. Events reach the document
controller with their arguments. `update:modelValue` also updates the controller's
value and emits `change`, so a component can implement `v-model`. Nested layout
widgets are passed to the default slot. Ordinary Vue slots also work between
project-authored components.

Quasar is optional. Import the components you use explicitly, for example
`import { QBtn, useQuasar } from 'quasar'`, and use `<QBtn>` in the template.
The host installs Quasar before rendering the component; its injection context
and Vue instance are shared with the rest of the UI.

The designer supports inline templates and CSS (including `scoped`), JavaScript,
TypeScript, relative Vue/JS/TS/JSON/CSS imports and local PNG/JPEG/SVG/WebP/GIF and
WOFF/WOFF2 assets. Keep these dependencies inside `UIComponents`. External SFC
blocks, CSS preprocessors/modules and arbitrary bare package imports are not part
of this authoring format. Use `vue` and optionally `quasar` as bare imports.
Production builds resolve these same sources through the normal build pipeline.

Components are executable project code. Open projects you trust. The renderer does
not provide Node APIs to components. A compilation or metadata error shows its
message with Reload and Choose project actions, so it can be fixed without
overwriting the existing UI documents.
