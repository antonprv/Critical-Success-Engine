// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { HelloPlugin } from "../../../Plugins/Hello/Source/HelloPlugin";
import type { IEditorPlugin } from "./EditorPlugin";

/** Editor plugins the shell may load. Add a plugin here; enable it from settings. */
export const PluginCatalog: readonly IEditorPlugin[] = [HelloPlugin];
